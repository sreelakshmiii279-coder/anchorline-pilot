export default function NotFound() {
  return (
    <>
      <section className="band"><div className="band-in"><div className="band-text"><div className="eyebrow">404</div><h1>Page not found</h1><p className="band-sub">That page does not exist. Family pages run from F01 to F14.</p></div></div></section>
      <div className="page"><div className="tiles">
        <a className="tile" href="/" style={{ textDecoration: 'none', color: 'inherit' }}><div className="k">Mr Anand</div><div className="v">Summary</div></a>
        <a className="tile" href="/karthik" style={{ textDecoration: 'none', color: 'inherit' }}><div className="k">Karthik</div><div className="v">Investment desk</div></a>
        <a className="tile" href="/family/F07" style={{ textDecoration: 'none', color: 'inherit' }}><div className="k">Clients</div><div className="v">Family view</div></a>
      </div></div>
    </>
  );
}
