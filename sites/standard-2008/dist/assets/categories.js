"use strict";

const categoryTabs = [...document.querySelectorAll('[role="tab"]')];
const categoryPanels = [...document.querySelectorAll('[role="tabpanel"]')];

function selectCategory(category) {
  for (const tab of categoryTabs) {
    const selected = tab.dataset.category === category;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  for (const panel of categoryPanels) {
    panel.hidden = panel.dataset.category !== category;
  }
}

for (const [index, tab] of categoryTabs.entries()) {
  tab.addEventListener("click", () => {
    selectCategory(tab.dataset.category);
    history.replaceState(null, "", `#category-${tab.dataset.category}`);
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  tab.addEventListener("keydown", event => {
    let nextIndex;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % categoryTabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + categoryTabs.length) % categoryTabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = categoryTabs.length - 1;
    else return;
    event.preventDefault();
    categoryTabs[nextIndex].focus();
    categoryTabs[nextIndex].click();
  });
}

function followHash() {
  const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const panel = target?.closest(".category-panel");
  if (!panel) return;
  selectCategory(panel.dataset.category);
  requestAnimationFrame(() => target.scrollIntoView({ block: "start", behavior: "instant" }));
}

selectCategory("standard");
followHash();
window.addEventListener("hashchange", followHash);
