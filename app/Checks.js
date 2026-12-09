// The brief's hard rules, shown as a checklist. Each check carries an icon and a word, never colour alone.
export default function Checks({ checks }) {
  return (
    <div className="checks">
      {checks.map((c) => {
        const state = c.pending ? 'pend' : c.ok ? 'ok' : 'bad';
        return (
          <div key={c.name} className={`check ${state}`}>
            <div className="ic" aria-hidden="true">{state === 'ok' ? '✓' : state === 'bad' ? '!' : '…'}</div>
            <div><b>{c.name} <span className={`pill ${state === 'ok' ? 'ok' : state === 'bad' ? 'red' : 'grey'}`}>{state === 'ok' ? 'held' : state === 'bad' ? 'breached' : 'in progress'}</span></b><span>{c.detail}</span></div>
          </div>
        );
      })}
    </div>
  );
}
