const functions: Record<string, { apply: (...args: number[]) => number; min: number; max: number }> = {
  min: { apply: Math.min, min: 1, max: Infinity },
  max: { apply: Math.max, min: 1, max: Infinity },
  ceil: { apply: Math.ceil, min: 1, max: 1 },
  floor: { apply: Math.floor, min: 1, max: 1 },
};

function parse(expression: string, days: number): number {
  if (expression.length > 1024) throw new Error('Quantity expression is too long');
  const tokens = expression.match(/\{days\}|\d+(?:\.\d+)?|[a-z]+|[^\s]/g) ?? [];
  let index = 0;

  function take(token: string): boolean {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  }

  function close() {
    if (!take(')')) throw new Error('Expected closing parenthesis');
  }

  function atom(): number {
    if (take('-')) return -atom();
    if (take('+')) return atom();
    if (take('(')) {
      const value = sum();
      close();
      return value;
    }
    const token = tokens[index++];
    if (token === '{days}') return days;
    if (token && /^\d+(?:\.\d+)?$/.test(token)) return Number(token);
    const operation = token && Object.hasOwn(functions, token) ? functions[token] : undefined;
    if (operation && take('(')) {
      const args = [sum()];
      while (take(',')) args.push(sum());
      close();
      if (args.length < operation.min || args.length > operation.max) throw new Error('Invalid argument count');
      return operation.apply(...args);
    }
    throw new Error('Expected a number, {days}, or quantity function');
  }

  function product(): number {
    let value = atom();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const operation = tokens[index++];
      const next = atom();
      if (operation === '/' && next === 0) throw new Error('Cannot divide by zero');
      value = operation === '*' ? value * next : value / next;
    }
    return value;
  }

  function sum(): number {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operation = tokens[index++];
      const next = product();
      value = operation === '+' ? value + next : value - next;
    }
    return value;
  }

  const value = sum();
  if (index !== tokens.length || !Number.isFinite(value)) throw new Error('Invalid quantity expression');
  return Math.max(1, Math.min(2_147_483_647, Math.trunc(value)));
}

export function quantity(expression: string, days: number): number {
  try {
    return parse(expression, days);
  } catch {
    return 1;
  }
}

export function validateQuantity(expression: string): void {
  parse(expression, 7);
}
