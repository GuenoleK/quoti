import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise private production helpers without starting the extension or native host.
export function loadFunctions(relativePath, names, globals = {}) {
  const path = new URL(`../${relativePath}`, import.meta.url);
  const source = ts.createSourceFile(path.pathname, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const declarations = names.map((name) => {
    const declaration = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
    if (!declaration) throw new Error(`Missing function ${name} in ${relativePath}`);
    return declaration.getText(source);
  });
  const context = vm.createContext(globals);
  vm.runInContext(ts.transpile(declarations.join("\n")), context);
  return context;
}
