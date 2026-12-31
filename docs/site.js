const menu = document.querySelector(".menu-toggle");
const nav = document.getElementById("primary-nav");
const narrow = matchMedia("(max-width: 1280px)");

function setMenu(open) {
  menu.setAttribute("aria-expanded", String(open));
  nav.classList.toggle("open", open);
}

function syncMenu() {
  menu.hidden = !narrow.matches;
  setMenu(false);
}

menu.closest(".header-inner").classList.add("menu-enhanced");
menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") === "false"));
nav.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (narrow.matches && link) {
    const destination = document.getElementById(link.hash.slice(1));
    setMenu(false);
    if (destination) {
      destination.setAttribute("tabindex", "-1");
      destination.focus({ preventScroll: true });
    }
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menu.focus();
  }
});
narrow.addEventListener("change", syncMenu);
syncMenu();

const tabList = document.querySelector("[data-tabs]");
const tabs = Array.from(tabList.querySelectorAll("button"));
const panels = tabs.map((tab) => document.getElementById(tab.dataset.panel));

function selectTab(selectedIndex, moveFocus = false) {
  tabs.forEach((tab, index) => {
    const selected = index === selectedIndex;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panels[index].hidden = !selected;
  });

  if (moveFocus) {
    tabs[selectedIndex].focus();
  }
}

tabList.setAttribute("role", "tablist");
tabs.forEach((tab, index) => {
  const panel = panels[index];
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-controls", panel.id);
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", tab.id);
  panel.tabIndex = 0;
  tab.addEventListener("click", () => selectTab(index));
  tab.addEventListener("keydown", (event) => {
    let next;
    switch (event.key) {
      case "ArrowLeft":
        next = (index + tabs.length - 1) % tabs.length;
        break;
      case "ArrowRight":
        next = (index + 1) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(next, true);
  });
});

function revealFragment() {
  const target = document.getElementById(location.hash.slice(1));
  if (!target) return;

  const panelIndex = panels.findIndex((panel) => panel.contains(target));
  let needsScroll = panelIndex >= 0;
  if (needsScroll) selectTab(panelIndex);
  let ancestor = target.closest("details");
  while (ancestor) {
    needsScroll ||= !ancestor.open;
    ancestor.open = true;
    ancestor = ancestor.parentElement.closest("details");
  }
  if (needsScroll) target.scrollIntoView();
}

selectTab(0);
tabList.closest(".case").classList.add("case-tabbed");
tabList.hidden = false;
revealFragment();
window.addEventListener("hashchange", revealFragment);

const canonicalUrl = document.querySelector('link[rel="canonical"]').href;

document.querySelectorAll("[data-share]").forEach((group) => {
  const title = group.dataset.shareTitle;
  const url = new URL(group.dataset.sharePath, canonicalUrl).href;
  const share = group.querySelector("[data-native-share]");
  const copy = group.querySelector("[data-copy-link]");
  const status = group.querySelector("[data-share-status]");
  const fallback = group.querySelector("[data-copy-fallback]");
  const field = fallback.querySelector("input");

  async function copyLink() {
    status.textContent = "";
    try {
      await navigator.clipboard.writeText(url);
      fallback.hidden = true;
      status.textContent = "Link copied.";
    } catch {
      field.value = url;
      fallback.hidden = false;
      field.focus();
      field.select();
      status.textContent = "Select and copy the link below.";
    }
  }

  copy.hidden = false;
  copy.addEventListener("click", copyLink);

  const shareData = { title, url };
  if (typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare(shareData))) {
    share.hidden = false;
    share.addEventListener("click", async () => {
      status.textContent = "";
      try {
        await navigator.share(shareData);
      } catch (error) {
        if (error.name !== "AbortError") {
          await copyLink();
        }
      }
    });
  }
});
