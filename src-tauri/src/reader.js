(() => {
  const root = document.querySelector('article') || document.querySelector('main') || document.body;
  if (!root) return { title: document.title, url: location.href, blocks: [] };
  const clone = root.cloneNode(true);
  clone.querySelectorAll('script,style,noscript,nav,footer,form,button,svg,iframe,aside').forEach((element) => element.remove());
  const blocks = [];
  const seen = new Set();
  for (const element of clone.querySelectorAll('h1,h2,h3,h4,p,li')) {
    if (element.querySelector('p,li,h1,h2,h3,h4')) continue;
    const value = (element.textContent || '').replace(/\s+/g, ' ').trim();
    if (value.length < 2 || seen.has(value)) continue;
    seen.add(value);
    const heading = /^H[1-4]$/.test(element.tagName);
    blocks.push({ type: heading ? 'heading' : 'paragraph', text: value });
    if (blocks.length >= 120) break;
  }
  if (!blocks.length) {
    const value = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    if (value) blocks.push({ type: 'paragraph', text: value.slice(0, 20000) });
  }
  return { title: document.title || root.textContent?.trim().slice(0, 120) || 'Статья', url: location.href, blocks };
})()
