interface Operand {
  value: number;
  percent?: boolean;
}

/** `1.250` is a thousand or a little over one, depending on the decimal separator of the app language. */
export function calculate(input: string, decimal: '.' | ',' = '.'): number | undefined {
  const grouped = decimal === ','
    ? /(?<![\d.,])[1-9]\d{0,2}(?:\.\d{3})+(?=(?:,\d+)?(?![\d.,]))/g
    : /(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})+(?=(?:\.\d+)?(?![\d.,]))/g;
  const expression = input.trim().replace(/−/g, '-').replace(/×/g, '*').replace(/÷/g, '/')
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660)).replace(/٬/g, '').replace(/٫/g, '.').replace(/٪/g, '%')
    .replace(grouped, number => number.replace(/[.,]/g, ''));
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(input.trim())) return;
  const compactPhone = /^\+?\d+(?:-\d+){2,}$/.test(expression) && expression.replace(/\D/g, '').length >= 7;
  if (expression.length > 120 || compactPhone || /^\d{1,2}-\d{1,2}-\d{2,4}$/.test(expression)
    || /^\+?\d{3}-\d{4}$/.test(expression) || /^\d{1,4}\/\d{1,2}\/\d{1,4}$/.test(expression)) return;
  const tokens = expression.match(/(?:\d+(?:[.,]\d+)?|[.,]\d+)|of|[()+*/%\-]|\S/gi) ?? [];
  let position = 0;
  let operation = false;
  const take = (token: string) => {
    if (tokens[position]?.toLowerCase() !== token) return false;
    position++;
    return true;
  };

  function factor(): Operand {
    let sign = 1;
    if (take('-')) sign = -1;
    else take('+');
    let value: number;
    if (take('(')) {
      value = sum();
      if (!take(')')) throw new Error('Unclosed parentheses');
    } else {
      const token = tokens[position++];
      if (!token || !/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(token)) throw new Error('Expected a number');
      value = Number(token.replace(',', '.'));
    }
    const percent = take('%');
    operation ||= percent;
    return { value: sign * value / (percent ? 100 : 1), percent };
  }

  function product(): Operand {
    let left = factor();
    for (;;) {
      const multiply = take('*') || (left.percent && take('of'));
      if (!multiply && !take('/')) return left;
      const right = factor().value;
      left = { value: multiply ? left.value * right : left.value / right };
      operation = true;
    }
  }

  function sum(): number {
    let value = product().value;
    for (;;) {
      const add = take('+');
      if (!add && !take('-')) return value;
      const right = product();
      const amount = right.percent ? value * right.value : right.value;
      value += add ? amount : -amount;
      operation = true;
    }
  }

  try {
    const value = sum();
    if (operation && position === tokens.length && Number.isFinite(value)) return Number(value.toPrecision(14));
  } catch {
    // Input is incomplete or is not a valid expression.
  }
}
