// Tests des en-têtes de service d'un fichier : seuls PDF et images matricielles sont servis en ligne.
import { expect, test } from "vitest";
import { entetesFichier } from "@/lib/documents/service";

test.each(["text/html", "image/svg+xml", "text/html; charset=utf-8", "application/xhtml+xml", ""])(
  "%s → téléchargement binaire sous CSP bac à sable",
  (type) => {
    const h = entetesFichier(type, "page.html", false);
    expect(h["Content-Type"]).toBe("application/octet-stream");
    expect(h["Content-Disposition"]).toMatch(/^attachment; filename\*=UTF-8''/);
    expect(h["Content-Security-Policy"]).toBe("sandbox; default-src 'none'");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
  },
);

test("PDF : en ligne, type d'origine, sans CSP", () => {
  const h = entetesFichier("application/pdf", "a.pdf", false);
  expect(h).toMatchObject({ "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "private, no-store" });
  expect(h["Content-Security-Policy"]).toBeUndefined();
});

test("image PNG : en ligne avec CSP", () => {
  const h = entetesFichier("image/png", "a.png", false);
  expect(h["Content-Type"]).toBe("image/png");
  expect(h["Content-Disposition"]).toBe("inline");
  expect(h["Content-Security-Policy"]).toBeDefined();
});

test("HEIC : jamais en ligne", () => {
  expect(entetesFichier("image/heic", "p.heic", false)["Content-Disposition"]).toMatch(/^attachment/);
});

test("téléchargement demandé : attachment avec nom encodé et assaini", () => {
  const h = entetesFichier("application/pdf", 'Facture é"\r\nX: y.pdf', true);
  expect(h["Content-Disposition"]).toBe("attachment; filename*=UTF-8''Facture%20%C3%A9___X%3A%20y.pdf");
  expect(h["Content-Disposition"]).not.toMatch(/[\r\n"]/);
});
