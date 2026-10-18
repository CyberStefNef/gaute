import { parseExpressionAt } from 'acorn';
// Parse public Svelte data without executing third-party JavaScript.
export function extractLiteral(html: string, marker: string): unknown {
  const index = html.lastIndexOf(marker);
  if (index < 0) throw new Error(`Source structure changed: ${marker} not found`);
  const ast = parseExpressionAt(html, index + marker.length, { ecmaVersion: 'latest' });
  function value(n: any): unknown {
    // AST is explicitly allow-listed.
    if (n.type === 'Literal') return n.value;
    if (n.type === 'Identifier' && n.name === 'undefined') return null;
    if (n.type === 'UnaryExpression' && n.operator === '-') return -Number(value(n.argument));
    if (n.type === 'ArrayExpression') return n.elements.map(value);
    if (n.type === 'ObjectExpression')
      return Object.fromEntries(
        n.properties.map((p: any) => {
          if (p.type !== 'Property' || p.computed || p.method)
            throw new Error('Unsafe source property');
          return [p.key.name ?? p.key.value, value(p.value)];
        }),
      );
    throw new Error(`Unsupported data node ${n.type}`);
  }
  return value(ast.type === 'SequenceExpression' ? ast.expressions[0] : ast);
}
