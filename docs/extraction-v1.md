# extraction v1: what receipt-quorum writes and review-desk reads

One JSON object per document. Money and dates are strings, as printed, plus `normalised`. Boxes are x, y, w, h from 0 to 1, or null.

{ "schema_version": 1,
  "doc_id": "cord-test-0001",
  "image": "images/cord-test-0001.png",
  "source": {"dataset": "cord-v2", "split": "test", "license": "CC-BY-4.0"},
  "fields": [
    {"name": "total", "value": "45,500", "normalised": "45500", "status": "agreed | disputed | missing",
     "votes": [{"reader": "ocr_rules", "value": "45,500", "normalised": "45500"}], "box": [0.6, 0.8, 0.2, 0.03]} ],
  "line_items": [{"name": "Iced Tea", "qty": "1", "price": "18,000"}],
  "checks": [{"id": "items_sum_to_subtotal", "ok": false, "detail": "36,000 against 45,500"}],
  "route": "auto | human",
  "route_reasons": ["total: 2 of 3 readers agree"],
  "run": {"id": "2026-12-25a", "started_at": "2026-12-25T12:00:00Z", "cost_usd": 0.0004} }

Corrections go back as JSON Lines, one per changed or confirmed field:
{"doc_id": "...", "field": "total", "before": "45,500", "after": "46,500", "action": "corrected | confirmed", "reason": "...",
 "corrected_at": "...Z", "corrected_by": "reviewer-1"}

receipt-quorum owns this file's meaning. If it has to change, receipt-quorum notes the change in its status file and keeps v1 valid.
