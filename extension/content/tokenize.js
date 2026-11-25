export function tokenize(text) {
  return String(text ?? '')
    .split(/(\s+)/)
    .filter((piece) => piece !== '')
    .map((piece) => {
      if (/^\s+$/.test(piece)) return { text: piece, word: null };
      const word = piece.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      return { text: piece, word: word === '' ? null : word };
    });
}
