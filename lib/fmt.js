export const money = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${x < 0 ? '-' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`);
export const pct = (x, d = 2) => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${x > 0 ? '+' : ''}${Number(x).toFixed(d)}%`);
export const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
export const when = (d) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d)) + ' ET' : '—');
export const whenIST = (d) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d)) + ' IST' : '—');
export const shortReason = (r) => String(r || '').split(' Source:')[0];
