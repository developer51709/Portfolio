/**
 * Last-resort card for failures the individual renderers don't catch, so a
 * broken upstream still shows a readable image instead of an empty frame.
 */
const W = 495;
const H = 195;

export function errorCard(message: string): string {
  const text = message
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${text}">
  <rect width="${W}" height="${H}" rx="18" fill="#060609"/>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="18" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
  <text x="${W / 2}" y="${H / 2 + 6}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif" font-size="13" fill="#6b7280">${text}</text>
</svg>`;
}
