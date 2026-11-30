import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const packs = {
  standard: "2008 标准包",
  feng: "神话再临·风",
  huo: "神话再临·火",
  lin: "神话再临·林",
  shan: "神话再临·山",
};
const factions = { wei: "魏", shu: "蜀", wu: "吴", qun: "群" };
const readData = name => JSON.parse(readFileSync(join(root, "data", `${name}.json`), "utf8"));
const identity = Object.keys(packs).flatMap(readData);
const guozhan = readData("guozhan");
const differences = new Map(readData("guozhan-differences").map(entry => [entry.characterId, entry]));
const cards = readData("guozhan-cards");
const characters = [...identity, ...guozhan];
const skillCount = characters.reduce((count, character) => count + character.skills.length, 0);

for (const character of characters) {
  if (!existsSync(join(root, "dist/assets/portraits", character.portrait))) {
    throw new Error(`缺少武将图片：${character.name}`);
  }
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function descriptions(skill) {
  return `<p class="original"><span class="label">原文</span>${escapeHtml(skill.original)}</p>
              <p class="plain"><span class="label">一句话</span>${escapeHtml(skill.plain)}</p>`;
}

function renderNote(text, label = "规则提示") {
  return `<p class="rule-note"><strong>${label}</strong> ${escapeHtml(text)}</p>`;
}

function renderSkill(skill, characterId, index) {
  const change = differences.get(characterId)?.skillChanges[skill.id];
  const highlight = change?.kind === "changed" || change?.kind === "added"
    ? renderNote(change.text, change.kind === "added" ? "国战新增" : "国战改动")
    : "";
  const related = (skill.related || []).map(item => `
              <details class="granted-skill">
                <summary>${escapeHtml(item.title)}</summary>
                ${descriptions(item)}
              </details>`).join("");
  return `            <section class="skill" aria-labelledby="${characterId}-skill-${index}">
              <h4 id="${characterId}-skill-${index}">${escapeHtml(skill.name)}</h4>
              ${highlight}${descriptions(skill)}${(change?.notes || []).map(note => renderNote(note)).join("")}${related}
            </section>`;
}

function renderCharacter(character) {
  const difference = differences.get(character.id);
  const group = (character.doubleGroup || [character.group]).map(id => factions[id]).join("／");
  const stats = difference ? `${group} · ${character.hp} 个半阴阳鱼` : `${group} · ${character.hp} 点体力`;
  const comparison = difference ? `
            <div class="comparison" data-status="${difference.status}">
              <p><strong>身份版对照</strong> ${escapeHtml(difference.summary)}
              ${difference.baselineId ? `<a href="#${difference.baselineId}">查看身份版</a>` : ""}</p>
              ${difference.removedSkills.length ? renderNote(difference.removedSkills.join("、"), "国战移除") : ""}
              ${(difference.notes || []).map(note => renderNote(note)).join("")}
            </div>` : "";
  const alias = character.alias ? `\n              <p class="alias">${escapeHtml(character.alias)}</p>` : "";
  return `        <article class="general" id="${character.id}" data-pack="${character.pack}" aria-labelledby="name-${character.id}">
          <figure class="portrait">
            <img src="./assets/portraits/${character.portrait}" alt="${escapeHtml(character.name)}" width="110" height="146" loading="${character.id === "caocao" ? "eager" : "lazy"}">
            <figcaption>
              <h3 id="name-${character.id}">${escapeHtml(character.name)}</h3>${alias}
              <p>${stats}</p>
              <p class="pack-name">${difference ? "国战标准" : packs[character.pack]}</p>
            </figcaption>
          </figure>
          <div class="skill-list">${comparison}
${character.skills.map((skill, index) => renderSkill(skill, character.id, index)).join("\n")}
          </div>
        </article>`;
}

const cardGroups = { exclusive: "国战特色牌", variant: "国战改版牌", derived: "对局中加入的牌" };
const cardSection = `<section class="faction card-section" id="guozhan-cards" aria-labelledby="card-title">
        <header class="faction-heading"><h2 id="card-title">国战游戏牌</h2><p>${cards.length} 种</p></header>
        ${Object.entries(cardGroups).map(([kind, title]) => `<section class="card-group" aria-labelledby="cards-${kind}">
          <h3 id="cards-${kind}">${title}</h3>
          ${kind === "derived" ? "<p>这些牌在对局中由其他牌的效果加入。</p>" : ""}
          ${cards.filter(card => card.kind === kind).map(card => {
            if (!existsSync(join(root, "dist/assets/cards", card.portrait))) {
              throw new Error(`缺少游戏牌图片：${card.name}`);
            }
            const original = card.original.replaceAll("<li>", "• ").replaceAll("<br>", "\n");
            return `<article class="game-card general" id="card-${card.id}" aria-labelledby="card-name-${card.id}">
              <figure class="portrait">
                <img src="./assets/cards/${card.portrait}" alt="${escapeHtml(card.name)}" width="110" height="146" loading="lazy">
              </figure>
              <div class="skill-list">
                <section class="skill">
                  <h4 id="card-name-${card.id}">${escapeHtml(card.name)}</h4>
                  <p class="card-type">${escapeHtml(card.type)}</p>
                  ${descriptions({ ...card, original })}
                  ${card.notes.map(note => renderNote(note)).join("")}
                </section>
              </div>
            </article>`;
          }).join("\n")}
        </section>`).join("\n")}
      </section>`;

const categories = [
  { id: "standard", name: "2008 标准包", members: identity.filter(character => character.pack === "standard") },
  { id: "shenhua", name: "神话再临·风火林山", members: identity.filter(character => character.pack !== "standard") },
  { id: "guozhan", name: "国战", members: guozhan },
];

const categoryTabs = categories.map((category, index) => `      <button type="button" role="tab" id="tab-${category.id}" aria-controls="category-${category.id}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-category="${category.id}">
        <span class="category-name">${category.name}</span>
        <span class="category-size">${category.members.length} 名武将</span>
      </button>`).join("\n");

const categoryPanels = categories.map(category => {
  const isGuozhan = category.id === "guozhan";
  const navigation = Object.entries(factions).map(([id, name]) => {
    const count = category.members.filter(character => character.group === id).length;
    return `        <a href="#${category.id}-${id}" class="nav-${id}"><span class="faction-name">${name}</span><span class="faction-count">${count} 名</span></a>`;
  }).join("\n");
  const sections = Object.entries(factions).map(([id, name]) => {
    const members = category.members.filter(character => character.group === id);
    const sectionId = `${category.id}-${id}`;
    return `      <section class="faction faction-${id}" id="${sectionId}" aria-labelledby="heading-${sectionId}">
      <header class="faction-heading">
        <h2 id="heading-${sectionId}">${name}</h2>
        <p>${members.length} 名武将</p>
      </header>
      <div class="general-list">
${members.map(renderCharacter).join("\n")}
      </div>
      </section>`;
  }).join("\n\n");
  return `    <section class="category-panel" id="category-${category.id}" role="tabpanel" aria-labelledby="tab-${category.id}" data-category="${category.id}">
      <nav class="faction-nav" aria-label="${category.name}势力导航">
        <div class="wrap nav-inner">
${navigation}
          ${isGuozhan ? '<a href="#guozhan-cards">游戏牌</a>' : ""}
        </div>
      </nav>
      <div class="wrap">
        ${isGuozhan ? '<p class="mode-note">国战标准武将按魏、蜀、吴、群排列。图下的半阴阳鱼是单张武将牌的数值，实战体力上限由主将和副将共同决定。技能以本站的身份版为对照。</p>' : ""}
${sections}
        ${isGuozhan ? cardSection : ""}
      </div>
    </section>`;
}).join("\n\n");

const glossary = [
  ["判定", "翻开牌堆顶一张牌，按这张牌的花色、颜色等决定结果。"],
  ["锁定技", "满足条件就自动生效，不能选择不发动。"],
  ["主公技", "在通常的身份局里，只有担任主公时才能使用或生效的技能。"],
  ["普通锦囊", "使用后当场结算的锦囊，如【过河拆桥】；【乐不思蜀】属于延时锦囊。"],
  ["失去体力", "也会掉血，但不算受到伤害，不会触发“受到伤害后”的技能。"],
  ["拼点", "双方各亮出一张手牌比点数，点数大者赢，平局不算发起者赢。"],
  ["限定技", "通常每局游戏只能发动一次的技能。"],
  ["觉醒技", "通常每局只触发一次，满足条件就生效，并改变体力上限或获得新技能。"],
  ["翻面", "武将牌背面朝上时，下一个回合会先翻回正面，并跳过该回合。"],
  ["重铸", "将一张牌置入弃牌堆，然后摸一张牌；重铸不算使用这张牌。"],
].map(([name, meaning]) => `        <div><dt>${name}</dt><dd>${meaning}</dd></div>`).join("\n");

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="2008 标准包、神话再临风火林山和国战标准武将技能速查，附国战技能差异和游戏牌。">
  <meta name="theme-color" content="#ffffff">
  <title>三国杀武将技能 · 标准、风火林山与国战</title>
  <link rel="stylesheet" href="./assets/styles.css">
  <script src="./assets/categories.js" defer></script>
</head>
<body id="top">
  <a class="skip-link" href="#content">跳到武将技能</a>
  <header class="page-heading wrap">
    <div>
      <h1>三国杀武将技能</h1>
      <p class="intro">2008 标准包 · 神话再临风火林山 · 国战标准</p>
    </div>
    <p class="totals">${characters.length} 个武将条目 <span>／</span> ${skillCount} 项初始技能</p>
  </header>
  <nav class="category-switcher" aria-label="武将分类">
    <div class="wrap category-tabs" role="tablist" aria-label="选择武将分类">
${categoryTabs}
    </div>
  </nav>
  <main id="content">
${categoryPanels}

    <aside class="glossary wrap" aria-labelledby="glossary-title">
      <h2 id="glossary-title">几个常见说法</h2>
      <dl>
${glossary}
      </dl>
    </aside>
  </main>
  <footer class="page-footer wrap">
    <p>技能、牌面与武将图片来自 <a href="https://github.com/libnoname/noname" target="_blank" rel="noopener noreferrer">无名杀</a> 标准包、神话再临与国战。<a href="./LICENSE.txt">项目许可证</a></p>
    <a class="back-top" href="#top">回到顶部</a>
  </footer>
</body>
</html>
`;

writeFileSync(join(root, "dist/index.html"), html.replace(/^[ \t]+$/gm, ""), "utf8");
console.log(`已生成 ${characters.length} 个武将条目、${skillCount} 项初始技能。`);
