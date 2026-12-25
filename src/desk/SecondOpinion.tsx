'use client';

import { markDifferences } from '@/core/diff';
import { sameMeaning, type Field } from '@/core/fields';
import type { Opinion } from '@/server/second-opinion';
import buttons from '@/ui/Button.module.css';
import { Key } from '@/ui/Key';
import styles from './SecondOpinion.module.css';

interface SecondOpinionProps {
  /** Null when the current value is not one that a model can be asked about. */
  field: Field | null;
  opinion: Opinion | null;
  /** The value in the ledger now. */
  shown: string | null;
  isAsking: boolean;
  isBusy: boolean;
  /** Every value has a decision, so there is nothing to ask about. */
  isIdle: boolean;
  onPress(): void;
}

/**
 * What a model says about the current value, when somebody asks. It has a strip of its own below
 * the enlarged print, always the same height, so that nothing moves when the answer arrives.
 */
export function SecondOpinion(props: SecondOpinionProps) {
  const { field, opinion, shown, isAsking, isBusy, isIdle, onPress } = props;
  const isSame = field && opinion ? sameMeaning(field.kind, opinion.value, shown) : false;
  return (
    <div className={styles.strip} data-asking={isAsking || undefined} data-idle={isIdle || undefined}>
      <p aria-live="polite">
        {isAsking && 'A model is reading the picture'}
        {!isAsking && opinion && field && <Words opinion={opinion} field={field} shown={shown} />}
      </p>
      {field && !opinion && (
        <button type="button" className={buttons.quiet} disabled={isBusy} onClick={onPress}>
          {isBusy ? 'Asking' : 'Second opinion'} <Key>O</Key>
        </button>
      )}
      {field && opinion?.readable && (
        <button type="button" className={isSame ? buttons.quiet : buttons.button} onClick={onPress}>
          {isSame ? 'Accept' : 'Take it'} <Key>O</Key>
        </button>
      )}
    </div>
  );
}

function Words({ opinion, field, shown }: { opinion: Opinion; field: Field; shown: string | null }) {
  const name = (
    <span title={opinion.source === 'recorded' ? 'A recorded answer that came with the demo' : undefined}>
      {opinion.model}
      {opinion.source === 'recorded' && ' (recorded)'}
    </span>
  );
  if (!opinion.readable) return <>{name} cannot read this value with certainty.</>;
  if (opinion.value === null) {
    return (
      <>
        {name} finds no {field.label.toLowerCase()} on the document.
      </>
    );
  }
  return (
    <>
      {name} reads{' '}
      <b className="data">
        {markDifferences(opinion.value, shown ?? '').map((run, position) =>
          run.differs && shown !== null ? <em key={position}>{run.text}</em> : <span key={position}>{run.text}</span>,
        )}
      </b>
      {opinion.line && opinion.line !== opinion.value && (
        <>
          {' '}
          in the line <q>{opinion.line}</q>
        </>
      )}
    </>
  );
}
