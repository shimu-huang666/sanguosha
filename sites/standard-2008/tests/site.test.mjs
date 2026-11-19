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

test("页面提供标准包与神话再临两个主分类", () => {
  assert.equal((html.match(/role="tab"/g) || []).length, 2);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 2);
  assert.match(html, /id="category-standard"/);
  assert.match(html, /id="category-shenhua"/);
  assert.match(html, /data-category="standard"/);
  assert.match(html, /data-category="shenhua"/);
  assert.ok(existsSync(join(root, "dist/assets/categories.js")));
});

test("标准包与游戏当前风火林山共 57 名，按魏蜀吴群排列", () => {
  assert.equal(articles.length, 57);
  assert.equal(characters.size, 57);
  assert.equal((html.match(/<section class="skill" /g) || []).length, 103);
  assert.deepEqual(
    [...html.matchAll(/class="faction faction-(wei|shu|wu|qun)"/g)].map(match => match[1]),
    ["wei", "shu", "wu", "qun", "wei", "shu", "wu", "qun"],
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

test("57 张武将图均是部署目录内的相对路径", () => {
  const images = [...html.matchAll(/<img src="([^\"]+)"/g)].map(match => match[1]);
  assert.equal(images.length, 57);
  for (const image of images) {
    assert.ok(image.startsWith("./assets/portraits/"), image);
    assert.ok(existsSync(join(root, "dist", image)), image);
  }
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
