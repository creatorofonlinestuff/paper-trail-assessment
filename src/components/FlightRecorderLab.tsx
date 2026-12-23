import React, { useState } from 'react';
import { Badge } from './ui/pt-ui';
import { useExamFlightRecorder } from './exam/useExamFlightRecorder';
import { createFlightRecorderIdbStorage } from '../lib/sync/flightRecorderIdb';

const SESSION_ID = 'preview-flight-attempt-1';

export function FlightRecorderLab() {
  const [text, setText] = useState('');
  const [storedCount, setStoredCount] = useState<number | null>(null);
  const { integrity, recordAnswerChange, recordPaste, recordQuestionViewed, recordSubmit } =
    useExamFlightRecorder({ sessionId: SESSION_ID });

  async function loadStored() {
    const storage = await createFlightRecorderIdbStorage();
    const chain = await storage.load(SESSION_ID);
    setStoredCount(chain.length);
  }

  return (
    <section className="section-card flight-lab" aria-labelledby="flight-lab-heading">
      <div className="section-heading">
        <div>
          <div className="eyebrow">TAMPER-EVIDENT ATTEMPT LOG</div>
          <h2 id="flight-lab-heading">Flight recorder</h2>
          <p>
            Answer changes are written as a hash chain, coalesced for 250 ms. A paste faster than
            120 characters per second is flagged as a burst.
          </p>
        </div>
        <Badge tone={integrity.verified ? 'success' : 'danger'}>
          {integrity.eventCount} events · {integrity.verified ? 'verified' : 'needs review'}
        </Badge>
      </div>

      <label className="flight-lab-field">
        Answer draft
        <textarea
          rows={4}
          value={text}
          placeholder="Type here to produce chained events…"
          onChange={(event) => {
            recordAnswerChange({ questionId: 'q1', previousAnswer: text, nextAnswer: event.target.value });
            setText(event.target.value);
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData?.getData('text') ?? '';
            if (pasted) recordPaste({ questionId: 'q1', chars: pasted.length, windowMs: 250 });
          }}
        />
      </label>

      <div className="flight-lab-actions">
        <button
          type="button"
          className="pt-secondary-button"
          onClick={() => recordPaste({ questionId: 'q1', chars: 400, windowMs: 1000 })}
        >
          Simulate paste burst
        </button>
        <button type="button" className="pt-secondary-button" onClick={() => recordQuestionViewed('q2')}>
          View question 2
        </button>
        <button type="button" className="pt-secondary-button" onClick={() => recordSubmit()}>
          Submit attempt
        </button>
        <button type="button" className="pt-secondary-button" onClick={() => void loadStored()}>
          Load stored events
        </button>
      </div>

      <p className="pt-muted" role="status">
        {integrity.pasteBurstCount} paste burst{integrity.pasteBurstCount === 1 ? '' : 's'} flagged ·{' '}
        {storedCount === null ? 'Storage not read yet' : `${storedCount} events in IndexedDB`}
      </p>
    </section>
  );
}
