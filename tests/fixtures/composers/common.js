// Shared by the fixture composers. Modes come from the page's query string.
window.MODE = Object.fromEntries(new URLSearchParams(location.search));
window.finalClick = async (site, caption, count, author) => {
  await fetch("/final", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ site, caption, count, author }) });
};
window.trimIfAsked = (el) => {
  if (MODE.trim) el.addEventListener("input", () => { if (el.innerText.length > 10) el.innerText = el.innerText.slice(0, 10); });
};
