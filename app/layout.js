import './globals.css';

export const metadata = {
  title: 'Anchorline Capital · News-Driven Pilot',
  description: 'A paper-trading pilot: every trade comes from a news event, with its reason and link.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <header className="nav">
          <div className="wrap">
            <a href="/" className="brand"><b>Anchorline Capital</b><span>News-driven pilot · paper account</span></a>
            <nav>
              <a href="/">Summary</a>
              <a href="/karthik">Investment desk</a>
              <a href="/family/F07">Family view</a>
            </nav>
          </div>
        </header>
        <main><div className="wrap">{children}</div></main>
        <footer><div className="wrap">Paper trading with pretend money at real prices (Alpaca paper account). A learning exercise, not investment advice. All times US Eastern (ET) with India time (IST) where it helps.</div></footer>
      </body>
    </html>
  );
}
