import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "dist/index.html"), "utf8");
const articles = [...html.matchAll(/<article class="general" id="([^"]+)"[\s\S]*?<\/article>/g)];
const characters = new Map(articles.map(match => [match[1], match[0]]));
const gameRoot = join(root, "../..");

test("页面提供标准包、神话再临和国战三个主分类", () => {
  assert.equal((html.match(/role="tab"/g) || []).length, 3);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 3);
  assert.match(html, /id="category-guozhan"/);
  assert.match(html, /id="category-standard"/);
  assert.match(html, /id="category-shenhua"/);
  assert.match(html, /data-category="standard"/);
  assert.match(html, /data-category="shenhua"/);
  assert.ok(existsSync(join(root, "dist/assets/categories.js")));
});

test("标准包与游戏当前风火林山共 57 名，按魏蜀吴群排列", () => {
  const identity = articles.map(([article]) => article).filter(article => !article.includes('data-pack="guozhan"'));
  assert.equal(identity.length, 57);
  assert.equal(articles.length, 117);
  assert.equal(characters.size, 117);
  assert.equal((identity.join("").match(/<section class="skill" /g) || []).length, 103);
  assert.deepEqual(
    [...html.matchAll(/class="faction faction-(wei|shu|wu|qun)"/g)].map(match => match[1]),
    ["wei", "shu", "wu", "qun", "wei", "shu", "wu", "qun", "wei", "shu", "wu", "qun"],
  );
  assert.ok(!characters.has("yuanshu"), "本次范围不包含袁术");
  for (const pack of ["feng", "huo", "lin", "shan"]) {
    assert.equal((html.match(new RegExp(`data-pack="${pack}"`, "g")) || []).length, 8);
  }
});

test("版本与实际游戏一致，魏延包含狂骨二选一及奇谋", () => {
  const zhoutai = characters.get("old_zhoutai");
  assert.ok(zhoutai, "缺少周泰");
  assert.match(zhoutai, /不屈/);
  assert.match(zhoutai, /点数/);
  assert.doesNotMatch(zhoutai, /回复至1|奋激|手牌上限/);

  const xiaoqiao = characters.get("xiaoqiao");
  assert.ok(xiaoqiao, "缺少小乔");
  assert.match(xiaoqiao, /防止此次伤害/);
  assert.match(xiaoqiao, /至多为5/);

  assert.match(characters.get("re_weiyan") || "", /回复1点体力或摸一张牌/);
  assert.match(characters.get("re_weiyan") || "", /奇谋/);
  assert.match(characters.get("re_pangde") || "", /鞬出/);
  assert.match(characters.get("menghuo") || "", /酋首/);
  assert.match(characters.get("re_xuhuang") || "", /截辎/);
});

test("觉醒和缠怨均附带对应版本的后续技能说明", () => {
  assert.match(characters.get("jiangwei") || "", /获得技能〖观星〗/);
  assert.match(characters.get("jiangwei") || "", /牌堆顶的五张牌/);
  assert.match(characters.get("liushan") || "", /获得技能〖激将〗/);
  assert.match(characters.get("sunce") || "", /获得技能〖英姿〗/);
  assert.match(characters.get("sunce") || "", /你的手牌上限为你的体力上限/);
  assert.match(characters.get("dengai") || "", /顺手牵羊/);
  assert.match(characters.get("re_yuji") || "", /你的其他技能失效/);
  assert.equal((html.match(/class="granted-skill"/g) || []).length, 6);
  assert.doesNotMatch(html, /reguanxing|reyingzi|rejijiang|\$\{get\./);
});

test("武将和卡牌图片均是部署目录内的相对路径", () => {
  const images = [...html.matchAll(/<img src="([^\"]+)"/g)].map(match => match[1]);
  assert.equal(images.filter(image => image.startsWith("./assets/portraits/")).length, 117);
  assert.equal(images.filter(image => image.startsWith("./assets/cards/")).length, 29);
  for (const image of images) {
    assert.match(image, /^\.\/assets\/(portraits|cards)\//);
    assert.ok(existsSync(join(root, "dist", image)), image);
  }
});

test("国战标准名单及初始技能顺序与游戏源码一致", () => {
  const roster = readFileSync(join(gameRoot, "mode/guozhan/src/character/normal.js"), "utf8");
  const declared = [...roster.matchAll(/^\t(gz_\w+): new Character\(\{([\s\S]*?)^\t\}\),/gm)];
  const data = JSON.parse(readFileSync(join(root, "data/guozhan.json"), "utf8"));
  assert.equal(data.length, 60);
  assert.deepEqual(data.map(character => character.id), declared.map(match => match[1]));
  assert.equal(data.flatMap(character => character.skills).length, 97);
  for (const [index, character] of data.entries()) {
    assert.deepEqual(character.skills.map(skill => skill.id), JSON.parse(declared[index][2].match(/skills: (\[[^\]]+\])/)[1]));
    assert.match(characters.get(character.id), /个半阴阳鱼/);
  }
});

test("国战差异标注覆盖全部武将，对照链接可定位", () => {
  const data = JSON.parse(readFileSync(join(root, "data/guozhan-differences.json"), "utf8"));
  assert.equal(data.length, 60);
  for (const [status, count] of [["changed", 41], ["same", 10], ["unmatched", 9]]) {
    assert.equal(data.filter(entry => entry.status === status).length, count);
  }
  for (const { characterId, baselineId } of data) {
    const article = characters.get(characterId);
    assert.match(article, /身份版对照/);
    if (baselineId) {
      assert.ok(characters.has(baselineId), baselineId);
      assert.ok(article.includes(`href="#${baselineId}"`), characterId);
    }
  }
  assert.match(characters.get("gz_weiyan"), /国战移除<\/strong> 奇谋/);
  assert.match(characters.get("gz_zhouyu"), /同花色牌/);
  assert.match(characters.get("gz_huangzhong"), /规则提示/);
});

test("国战游戏牌放在四个势力之后，包含特色、改版和衍生牌", () => {
  const cards = JSON.parse(readFileSync(join(root, "data/guozhan-cards.json"), "utf8"));
  const cardSection = html.slice(html.indexOf('<section class="faction card-section"'));
  assert.ok(html.indexOf('id="guozhan-cards"') > html.indexOf('id="guozhan-qun"'));
  assert.match(html, /href="#guozhan-cards"/);
  for (const [kind, count] of [["exclusive", 21], ["variant", 3], ["derived", 5]]) {
    assert.equal(cards.filter(card => card.kind === kind).length, count);
  }
  for (const card of cards) {
    assert.ok(cardSection.includes(`id="card-${card.id}"`), card.id);
    assert.ok(existsSync(join(gameRoot, card.source.split("#")[0])), card.source);
  }
  assert.doesNotMatch(cardSection, /&lt;(li|br)&gt;/);
});

test("新增名单、初始技能和关联技能原文均对应游戏源文件", () => {
  const packageSource = readFileSync(join(gameRoot, "character/shenhua.js"), "utf8");
  const records = ["feng", "huo", "lin", "shan"].flatMap(pack => {
    const packData = JSON.parse(readFileSync(join(root, "data", `${pack}.json`), "utf8"));
    const ids = JSON.parse(packageSource.match(new RegExp(`shenhua_${pack}:\\s*(\\[[^\\]]+\\])`))[1]);
    assert.deepEqual(packData.map(character => character.id), ids);
    return packData;
  });
  const skills = records.flatMap(character =>
    character.skills.flatMap(skill => [skill, ...(skill.related || [])]),
  );
  const skillNames = Object.fromEntries(skills.map(skill => [skill.id, skill.name]));
  assert.equal(skills.length, 69);

  for (const character of records) {
    const declaration = packageSource.match(new RegExp(`^  ${character.id}: \\{([\\s\\S]*?)^  \\},?\\r?$`, "m"))[1];
    const expectedSkills = JSON.parse(declaration.match(/skills: (\[[^\]]+\])/)[1]);
    assert.deepEqual(character.skills.map(skill => skill.id), expectedSkills, character.name);
  }

  for (const skill of skills) {
    const [filename, key] = skill.source.split("#");
    const source = readFileSync(join(gameRoot, filename), "utf8");
    const declaration = source.match(new RegExp(`^  ${key}: (.*?),?\\r?$`, "m"))[1];
    const original = declaration.startsWith('"')
      ? JSON.parse(declaration)
      : declaration.slice(1, -1).replace(/\$\{get\.poptip\("([^"]+)"\)\}/g, (_, id) => `〖${skillNames[id]}〗`);
    assert.equal(skill.original, original, `${skill.name}：${skill.source}`);
    assert.equal((skill.plain.match(/。/g) || []).length, 1, skill.name);
    assert.ok(skill.plain.endsWith("。"), skill.name);
  }
});
