import ts from "typescript";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

// Check the shipping modules, not fixture strings or mock imports in test sources.
export function inspectModule(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const shell = file.startsWith("shell/");
  const imports = new Map(),
    calls = [],
    violations = [];
  function fail(n, reason) {
    violations.push(
      file +
        ":" +
        (tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1) +
        " " +
        reason,
    );
  }
  function boundary(n) {
    if (
      shell &&
      n &&
      ts.isStringLiteralLike(n) &&
      /^(?:@tauri-apps\/)|(?:^|\/)platform\/ipc(?:\.ts)?$/.test(n.text)
    )
      fail(n, "native access in shell");
  }
  for (const n of tree.statements) {
    if (ts.isExportDeclaration(n)) boundary(n.moduleSpecifier);
    if (!ts.isImportDeclaration(n)) continue;
    boundary(n.moduleSpecifier);
    const spec = n.moduleSpecifier.text;
    const native = spec === "@tauri-apps/api/core",
      adapter =
        spec.endsWith("platform/ipc") ||
        (file.startsWith("platform/") && spec === "./ipc");
    if (!native && !adapter) continue;
    const bindings = n.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      if (native) fail(n, "use named imports for native commands");
    } else
      for (const i of bindings.elements) {
        if ((i.propertyName ?? i.name).text === "invoke")
          imports.set(i.name.text, native ? "native" : "typed");
      }
  }
  function visit(n) {
    if (
      shell &&
      ((ts.isIdentifier(n) && n.text === "localStorage") ||
        (ts.isElementAccessExpression(n) &&
          ts.isStringLiteralLike(n.argumentExpression) &&
          n.argumentExpression.text === "localStorage"))
    )
      fail(n, "storage access in shell");
    if (ts.isCallExpression(n)) {
      if (
        n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        n.expression.getText(tree) === "require"
      )
        boundary(n.arguments[0]);
      if (
        ts.isIdentifier(n.expression) &&
        imports.has(n.expression.text) &&
        file !== "platform/ipc.ts"
      ) {
        const arg = n.arguments[0],
          kind = imports.get(n.expression.text);
        if (arg && ts.isStringLiteralLike(arg))
          calls.push({ file, kind, name: arg.text });
        else
          calls.push({
            file,
            kind,
            expression: arg?.getText(tree).replace(/\s+/g, " "),
          });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(tree);
  return { violations, calls };
}
export async function scan(root) {
  const calls = [],
    violations = [];
  for (const file of (await readdir(root, { recursive: true })).sort()) {
    if (!/\.tsx?$/.test(file) || /\.(?:test|spec|d)\.tsx?$/.test(file))
      continue;
    const row = inspectModule(file, await readFile(join(root, file), "utf8"));
    violations.push(...row.violations);
    calls.push(...row.calls);
  }
  return { violations, calls };
}
