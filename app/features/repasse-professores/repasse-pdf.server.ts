/**
 * PDF do repasse de professores (reusa pdf-lib, mesmo padrão do
 * relatorio-pdf.server.ts) — agrupa por professor só quando o plano
 * permite filtrar por professor (hoje só Pilates, ver
 * permiteFiltroProfessor); nas demais modalidades os alunos ficam numa
 * lista única sem subtotal por professor.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { calcularMensalidadeCentavos, calcularResumoRepasse, formatarCentavos, repasseDaLinhaCentavos } from "./plano-preco-mensal";
import type { ClienteRepasseRow } from "./buscar-clientes-plano.server";

const A4_LARGURA = 595.28;
const A4_ALTURA = 841.89;
const MARGEM = 40;
const COR_TEXTO = rgb(0.1, 0.1, 0.1);
const COR_SUAVE = rgb(0.45, 0.45, 0.45);
const COR_LINHA = rgb(0.85, 0.85, 0.85);
const COR_LARANJA = rgb(0.85, 0.45, 0.1);

const COL_CLIENTE = MARGEM;
const COL_PLANO = MARGEM + 190;
const COL_MENSAL = MARGEM + 370;
const COL_REPASSE = MARGEM + 450;

interface Contexto {
  doc: PDFDocument;
  fonte: PDFFont;
  fonteBold: PDFFont;
}

interface Cursor {
  page: PDFPage;
  y: number;
}

function sanitizarWinAnsi(texto: string): string {
  return texto.replace(/−/g, "-");
}

function novaPagina(ctx: Contexto): Cursor {
  const page = ctx.doc.addPage([A4_LARGURA, A4_ALTURA]);
  return { page, y: A4_ALTURA - MARGEM };
}

function garantirEspaco(ctx: Contexto, cursor: Cursor, altura: number): Cursor {
  if (cursor.y - altura < MARGEM) {
    return novaPagina(ctx);
  }
  return cursor;
}

function professorDefinido(nome: string | null | undefined): boolean {
  return Boolean(nome?.trim());
}

type SecaoRepasse = {
  professor: string;
  clientes: ClienteRepasseRow[];
  totalRepasseCentavos: number;
};

function agruparClientes(clientes: ClienteRepasseRow[], dividirPorProfessor: boolean): SecaoRepasse[] {
  if (!dividirPorProfessor) {
    const ordenados = [...clientes].sort((a, b) => a.nomeCliente.localeCompare(b.nomeCliente, "pt-BR"));
    return [
      {
        professor: "",
        clientes: ordenados,
        totalRepasseCentavos: calcularResumoRepasse(clientes).totalRepasseCentavos,
      },
    ];
  }

  const mapa = new Map<string, ClienteRepasseRow[]>();
  for (const cliente of clientes) {
    const chave = professorDefinido(cliente.nomeProfessor) ? cliente.nomeProfessor!.trim() : "";
    const lista = mapa.get(chave) ?? [];
    lista.push(cliente);
    mapa.set(chave, lista);
  }

  return [...mapa.entries()]
    .map(([professor, lista]) => ({
      professor,
      clientes: lista.sort((a, b) => a.nomeCliente.localeCompare(b.nomeCliente, "pt-BR")),
      totalRepasseCentavos: calcularResumoRepasse(lista).totalRepasseCentavos,
    }))
    .sort((a, b) => {
      if (!a.professor) return 1;
      if (!b.professor) return -1;
      return a.professor.localeCompare(b.professor, "pt-BR");
    });
}

function truncar(texto: string, maxCaracteres: number): string {
  const valor = sanitizarWinAnsi(texto.trim());
  if (valor.length <= maxCaracteres) return valor;
  return `${valor.slice(0, maxCaracteres - 1).trimEnd()}…`;
}

function desenharCabecalhoTabela(ctx: Contexto, cursor: Cursor): Cursor {
  cursor.page.drawText("Cliente", { x: COL_CLIENTE, y: cursor.y, size: 9, font: ctx.fonteBold, color: COR_SUAVE });
  cursor.page.drawText("Plano", { x: COL_PLANO, y: cursor.y, size: 9, font: ctx.fonteBold, color: COR_SUAVE });
  cursor.page.drawText("Mensal", { x: COL_MENSAL, y: cursor.y, size: 9, font: ctx.fonteBold, color: COR_SUAVE });
  cursor.page.drawText("Repasse", { x: COL_REPASSE, y: cursor.y, size: 9, font: ctx.fonteBold, color: COR_SUAVE });
  cursor.y -= 14;
  cursor.page.drawLine({
    start: { x: MARGEM, y: cursor.y },
    end: { x: A4_LARGURA - MARGEM, y: cursor.y },
    thickness: 0.5,
    color: COR_LINHA,
  });
  cursor.y -= 10;
  return cursor;
}

function desenharSecao(ctx: Contexto, cursorInicial: Cursor, secao: SecaoRepasse): Cursor {
  let cursor = cursorInicial;

  if (professorDefinido(secao.professor)) {
    cursor = garantirEspaco(ctx, cursor, 40);
    cursor.page.drawText(`Professor: ${secao.professor}`, {
      x: MARGEM,
      y: cursor.y,
      size: 11,
      font: ctx.fonteBold,
      color: COR_TEXTO,
    });
    cursor.y -= 16;
  }

  cursor = garantirEspaco(ctx, cursor, 30);
  cursor = desenharCabecalhoTabela(ctx, cursor);

  for (const cliente of secao.clientes) {
    cursor = garantirEspaco(ctx, cursor, 16);
    const mensal = calcularMensalidadeCentavos(cliente.valorCentavos, cliente.nomePlano);
    const repasse = repasseDaLinhaCentavos(cliente);
    const nomePlano = cliente.diasTrancados
      ? `${truncar(cliente.nomePlano, 14)} (tranc. ${cliente.diasTrancados}d)`
      : truncar(cliente.nomePlano, 24);

    cursor.page.drawText(truncar(cliente.nomeCliente, 28), { x: COL_CLIENTE, y: cursor.y, size: 9.5, font: ctx.fonte, color: COR_TEXTO });
    cursor.page.drawText(nomePlano, { x: COL_PLANO, y: cursor.y, size: 9.5, font: ctx.fonte, color: COR_TEXTO });
    cursor.page.drawText(mensal == null ? "—" : formatarCentavos(mensal), { x: COL_MENSAL, y: cursor.y, size: 9.5, font: ctx.fonte, color: COR_TEXTO });
    cursor.page.drawText(repasse == null ? "—" : formatarCentavos(repasse), { x: COL_REPASSE, y: cursor.y, size: 9.5, font: ctx.fonte, color: COR_TEXTO });
    cursor.y -= 16;
  }

  cursor = garantirEspaco(ctx, cursor, 20);
  cursor.page.drawLine({
    start: { x: MARGEM, y: cursor.y },
    end: { x: A4_LARGURA - MARGEM, y: cursor.y },
    thickness: 0.5,
    color: COR_LINHA,
  });
  cursor.y -= 12;
  cursor.page.drawText(`Subtotal: ${formatarCentavos(secao.totalRepasseCentavos)}`, {
    x: COL_REPASSE,
    y: cursor.y,
    size: 9.5,
    font: ctx.fonteBold,
    color: COR_TEXTO,
  });
  cursor.y -= 22;

  return cursor;
}

function nomeMesReferencia(mes: number): string {
  const nomes = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
  ];
  return nomes[mes - 1] ?? String(mes);
}

export function slugNomeArquivo(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export function montarNomeArquivoRepassePdf(
  planoLabel: string,
  professorFiltro: string,
  mes: number,
  ano: number,
): string {
  const sufixoProfessor = professorFiltro !== "todos" ? `_${slugNomeArquivo(professorFiltro)}` : "";
  return `repasse_${slugNomeArquivo(planoLabel)}${sufixoProfessor}_${String(mes).padStart(2, "0")}_${ano}.pdf`;
}

export async function gerarRepassePdf(
  mes: number,
  ano: number,
  planoLabel: string,
  professorFiltro: string,
  clientes: ClienteRepasseRow[],
  dividirPorProfessor: boolean,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const fonteBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ctx: Contexto = { doc, fonte, fonteBold };

  let cursor = novaPagina(ctx);

  const titulo =
    professorFiltro !== "todos" ? `Repasse ${planoLabel} — ${professorFiltro}` : `Repasse ${planoLabel}`;
  cursor.page.drawText(titulo, { x: MARGEM, y: cursor.y, size: 16, font: fonteBold, color: COR_TEXTO });
  cursor.y -= 20;

  const resumo = calcularResumoRepasse(clientes);
  const sufixo = resumo.totalAlunos !== 1 ? "s" : "";
  cursor.page.drawText(
    `Referência: ${nomeMesReferencia(mes)}/${ano} · ${resumo.totalAlunos} aluno${sufixo}`,
    { x: MARGEM, y: cursor.y, size: 11, font: fonte, color: COR_SUAVE },
  );
  cursor.y -= 12;
  cursor.page.drawLine({
    start: { x: MARGEM, y: cursor.y },
    end: { x: A4_LARGURA - MARGEM, y: cursor.y },
    thickness: 1,
    color: COR_LINHA,
  });
  cursor.y -= 18;

  const secoes = agruparClientes(clientes, dividirPorProfessor);
  for (const secao of secoes) {
    cursor = desenharSecao(ctx, cursor, secao);
  }

  cursor = garantirEspaco(ctx, cursor, 40);
  cursor.page.drawLine({
    start: { x: MARGEM, y: cursor.y },
    end: { x: A4_LARGURA - MARGEM, y: cursor.y },
    thickness: 1,
    color: COR_LINHA,
  });
  cursor.y -= 18;
  cursor.page.drawText(`Total geral do repasse: ${formatarCentavos(resumo.totalRepasseCentavos)}`, {
    x: MARGEM,
    y: cursor.y,
    size: 12,
    font: fonteBold,
    color: COR_LARANJA,
  });
  if (resumo.alunosSemMensalidade > 0) {
    cursor.y -= 16;
    cursor.page.drawText(
      `${resumo.alunosSemMensalidade} aluno${resumo.alunosSemMensalidade !== 1 ? "s" : ""} sem mensalidade calculável (não entram no total acima).`,
      { x: MARGEM, y: cursor.y, size: 8.5, font: fonte, color: COR_SUAVE },
    );
  }

  return doc.save();
}
