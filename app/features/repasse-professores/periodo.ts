/** Mês e ano dos filtros — compartilhado pela tela de repasse e pelo resultado por modalidade. */

export const MESES = [
  { valor: 1, label: "Janeiro" },
  { valor: 2, label: "Fevereiro" },
  { valor: 3, label: "Março" },
  { valor: 4, label: "Abril" },
  { valor: 5, label: "Maio" },
  { valor: 6, label: "Junho" },
  { valor: 7, label: "Julho" },
  { valor: 8, label: "Agosto" },
  { valor: 9, label: "Setembro" },
  { valor: 10, label: "Outubro" },
  { valor: 11, label: "Novembro" },
  { valor: 12, label: "Dezembro" },
];

export function anosDisponiveis(): number[] {
  const anoAtual = new Date().getFullYear();
  return [anoAtual - 1, anoAtual, anoAtual + 1];
}

export function labelDoMes(mes: number): string {
  return MESES.find((m) => m.valor === mes)?.label ?? "";
}

/** Classe dos <select> nativos — o kit de UI não tem componente de Select. */
export const selectClass =
  "h-9 w-full rounded-md border border-transparent bg-input/50 px-3 text-sm outline-none transition-[color,box-shadow,background-color] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50";

export function formatarPercentual(fracao: number): string {
  return `${(fracao * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}
