import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
  type Attributes,
  type Context,
  type Span,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { ExportResultCode, hrTimeToMilliseconds, W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type SpanExporter,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import type { Sql } from './database';

/**
 * One trace for each document, from the import to the last export.
 *
 * A review is spread over hours, people and server processes, so no request can hold the trace
 * open. The import starts it and stores its `traceparent` with the document, and whatever happens
 * to the document later becomes a child of that import.
 */

const SCOPE = 'review-desk';
const propagator = new W3CTraceContextPropagator();

/** Spans go to any OTLP backend, or to a file that `pnpm trace` reads, or nowhere. */
function processors(environment: NodeJS.ProcessEnv): SpanProcessor[] {
  const file = environment['REVIEW_DESK_TRACE_FILE'];
  const toBackend =
    environment['OTEL_EXPORTER_OTLP_ENDPOINT'] ?? environment['OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'];
  return [
    ...(toBackend ? [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })] : []),
    ...(file ? [new SimpleSpanProcessor({ exporter: new FileExporter(file) })] : []),
  ];
}

const isTracing = (): boolean =>
  ['REVIEW_DESK_TRACE_FILE', 'OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'].some(
    (name) => Boolean(process.env[name]),
  );

/** Called once for each process. Returns what sends the last spans before the process ends. */
export function startTracing(environment: NodeJS.ProcessEnv = process.env): () => Promise<void> {
  const spanProcessors = processors(environment);
  if (spanProcessors.length === 0) return async () => {};
  const name = environment['OTEL_SERVICE_NAME'] ?? SCOPE;
  const resource = defaultResource().merge(resourceFromAttributes({ 'service.name': name }));
  const provider = new TracerProvider({ resource, spanProcessors });
  trace.setGlobalTracerProvider(provider);
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(propagator);
  return () => provider.shutdown();
}

/** Starts the trace of a document. `work` gets the text to store with the document. */
export function traceImport<Result>(
  docId: string,
  attributes: Attributes,
  work: (traceContext: string | null, span: Span) => Promise<Result>,
): Promise<Result> {
  return run('import document', { 'document.id': docId, ...attributes }, ROOT_CONTEXT, (span) => {
    const carrier: { traceparent?: string } = {};
    propagator.inject(trace.setSpan(ROOT_CONTEXT, span), carrier, {
      set: (target: typeof carrier, key, value) => void Object.assign(target, { [key]: value }),
    });
    return work(carrier.traceparent ?? null, span);
  });
}

/** Does `work` as one step in the trace of a document. */
export async function traceStep<Result>(
  sql: Sql,
  docId: string,
  name: string,
  attributes: Attributes,
  work: (span: Span) => Promise<Result>,
): Promise<Result> {
  const parent = await traceOf(sql, docId);
  if (!parent) return work(trace.wrapSpanContext({ traceId: '', spanId: '', traceFlags: 0 }));
  return run(name, { 'document.id': docId, ...attributes }, parent, work);
}

/** Notes a step that is over, for work that only learns at its end which document it was about. */
export async function noteStep(
  sql: Sql,
  docId: string,
  name: string,
  startedAt: number,
  attributes: Attributes,
): Promise<void> {
  const parent = await traceOf(sql, docId);
  if (!parent) return;
  const request = trace.getActiveSpan()?.spanContext();
  trace
    .getTracer(SCOPE)
    .startSpan(
      name,
      {
        startTime: startedAt,
        attributes: { 'document.id': docId, ...attributes },
        links: request ? [{ context: request }] : [],
      },
      parent,
    )
    .end();
}

async function traceOf(sql: Sql, docId: string): Promise<Context | null> {
  if (!isTracing()) return null;
  const [row] = await sql.query<{ trace_context: string | null }>(
    'select trace_context from documents where doc_id = $1',
    [docId],
  );
  return row?.trace_context ? contextFrom(row.trace_context) : null;
}

function contextFrom(traceparent: string): Context {
  return propagator.extract(ROOT_CONTEXT, { traceparent }, {
    get: (carrier: Record<string, string>, key) => carrier[key],
    keys: (carrier) => Object.keys(carrier),
  });
}

/** The 32 characters that a tracing backend is searched with. */
export function traceIdOf(traceContext: string | null): string | null {
  return traceContext?.split('-')[1] ?? null;
}

function run<Result>(
  name: string,
  attributes: Attributes,
  parent: Context,
  work: (span: Span) => Promise<Result>,
): Promise<Result> {
  // The request that this happened in has a trace of its own. The link leads to it.
  const request = trace.getActiveSpan()?.spanContext();
  const links = request ? [{ context: request }] : [];
  return trace.getTracer(SCOPE).startActiveSpan(name, { attributes, links }, parent, async (span) => {
    try {
      return await work(span);
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** One line of the trace file. */
export interface StoredSpan {
  traceId: string;
  spanId: string;
  parentId: string | null;
  name: string;
  scope: string;
  start: string;
  milliseconds: number;
  isError: boolean;
  attributes: Attributes;
}

/** Leaves out the spans that Next makes for every request: they belong in a real backend. */
class FileExporter implements SpanExporter {
  constructor(private readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
  }

  export(spans: ReadableSpan[], done: (result: { code: ExportResultCode }) => void): void {
    const lines = spans
      .filter((span) => span.instrumentationScope.name !== 'next.js')
      .map((span) => `${JSON.stringify(toStored(span))}\n`);
    if (lines.length > 0) appendFileSync(this.file, lines.join(''));
    done({ code: ExportResultCode.SUCCESS });
  }

  async shutdown(): Promise<void> {}
}

function toStored(span: ReadableSpan): StoredSpan {
  const { traceId, spanId } = span.spanContext();
  return {
    traceId,
    spanId,
    parentId: span.parentSpanContext?.spanId ?? null,
    name: span.name,
    scope: span.instrumentationScope.name,
    start: new Date(hrTimeToMilliseconds(span.startTime)).toISOString(),
    milliseconds: Math.round(hrTimeToMilliseconds(span.duration) * 100) / 100,
    isError: span.status.code === SpanStatusCode.ERROR,
    attributes: span.attributes,
  };
}
