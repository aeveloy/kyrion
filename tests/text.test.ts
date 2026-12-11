import { test } from "node:test";
import assert from "node:assert/strict";
import { isExplosion, logLevel, ordinal, parseSpans, playerOf, versionAtLeast } from "../src/lib/text.ts";
import { defaultsFor, settingsFor } from "../src/lib/settings.ts";

test("ordinals", () => {
  const got = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112, 113].map(ordinal);
  assert.deepEqual(got, ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th", "112th", "113th"]);
});

test("version compare", () => {
  assert.ok(versionAtLeast("26.1", "1.21.9"));
  assert.ok(versionAtLeast("1.21.10", "1.21.9"));
  assert.ok(versionAtLeast("1.18", "1.18"));
  assert.ok(!versionAtLeast("1.8.9", "1.14"));
});

test("color codes: a color resets formatting, ANSI is understood", () => {
  const spans = parseSpans("§lbold §agreen \x1b[31mred\x1b[0m plain");
  assert.equal(spans[0].bold, true);
  assert.equal(spans[1].bold, undefined);
  assert.equal(spans[1].color, "#55FF55");
  assert.equal(spans[2].color, "#FF5773");
  assert.equal(spans[3].color, undefined);
});

test("log levels", () => {
  assert.equal(logLevel("[12:00:00 WARN]: careful"), "WARN");
  assert.equal(logLevel("[12:00:00] [Server thread/ERROR]: boom"), "ERROR");
  assert.equal(logLevel("[12:00:00 INFO]: Done"), "INFO");
});

test("settings adapt to version", () => {
  assert.equal(defaultsFor("1.8.9").gamemode, "0");
  assert.equal(defaultsFor("1.21.4").gamemode, "survival");
  assert.ok(!settingsFor("1.16.5").some((g) => g.fields.some((f) => f.key === "simulation-distance")));
});

test("player names in log lines", () => {
  assert.equal(playerOf("[12:00:00] [Server thread/INFO]: Steve joined the game"), "Steve");
  assert.equal(playerOf("[12:00:00] [Server thread/INFO]: <Alex_1> hello there"), "Alex_1");
  assert.equal(playerOf("[12:00:00] [Server thread/INFO]: Steve[/127.0.0.1:5000] logged in with entity id 3"), "Steve");
  assert.equal(playerOf("[12:00:00] [Server thread/INFO]: Done (3.2s)! For help, type \"help\""), null);
  assert.ok(isExplosion("[12:00:00] [Server thread/INFO]: Steve was blown up by Creeper"));
});
