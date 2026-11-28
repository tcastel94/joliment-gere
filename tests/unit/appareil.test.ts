// Tests unitaires du libellé d'appareil déduit du User-Agent (affiché dans la liste des sessions).
import { expect, test } from "vitest";
import { decrireAppareil } from "@/lib/auth/appareil";

test.each([
  ["Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", "Chrome sur Android"],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "Safari sur iPhone"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox sur Windows"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0", "Edge sur Mac"],
  ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Chrome sur Linux"],
])("%s", (ua, attendu) => expect(decrireAppareil(ua)).toBe(attendu));

test("User-Agent absent ou inconnu", () => {
  expect(decrireAppareil(null)).toBe("Appareil inconnu");
  expect(decrireAppareil("curl/8.0")).toBe("Navigateur sur appareil inconnu");
});
