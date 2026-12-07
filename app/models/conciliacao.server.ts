import { db } from "~/db.server";
import { dataDoDiaISO, somarDiasISO } from "~/lib/despesas-calendar";
import {
	INICIO_CONCILIACAO,
	MAQUINAS_STONE,
	descricaoDaReceita,
	diaNoBanco,
	formaDaReceita,
} from "~/lib/stone";
import {
	ajustesDoArquivo,
	depositosDoArquivo,
	type AjusteStone,
	type DepositoStone,
} from "~/models/stone.server";

/**
 * Conciliação dos cartões: a partir de `INICIO_CONCILIACAO` os cartões entram
 * nas receitas por aqui, e não mais pela importação do extrato bancário.
 * Cada depósito da Stone (um por bandeira e tipo, igual à linha do extrato)
 * vira, quando o usuário confirma, uma receita Débito/Crédito no dia em que o
 * banco credita (`diaNoBanco`: depósito registrado no fim de semana ou em
 * feriado do DF cai no dia útil seguinte). Os valores vêm dos arquivos da Stone já baixados
 * (`stone_arquivos`), nunca do formulário.
 *
 * A receita leva `origem_stone = "STONECODE|ID_DO_DEPOSITO"`, o que torna
 * confirmar de novo idempotente. Dia que já tem receita "RECEBIMENTO STONE"
 * vinda do extrato aparece como "importado pelo extrato" e não pode ser
 * confirmado, para não duplicar.
 */

export type DepositoConciliacao = DepositoStone & {
	stoneCode: string;
	apelido: string;
	/** Dia do arquivo da Stone; difere de `DiaCartao.dia` quando o banco creditou depois. */
	diaStone: string;
	lancada: boolean;
};

export type DiaCartao = {
	dia: string;
	depositos: DepositoConciliacao[];
	totalStone: number;
	/** Soma das receitas "RECEBIMENTO STONE" importadas do extrato no dia. */
	totalExtrato: number;
	/** Líquido das parcelas que a Stone previu pagar (dia do banco). */
	previsto: number;
	/** Líquido das parcelas que a Stone de fato pagou. */
	pagas: number;
	/** Parte do previsto que não foi paga (arquivo do dia já baixado). */
	naoPago: number;
	/** Descontos e ajustes da Stone no depósito; depositado = pagas + soma dos ajustes. */
	ajustes: (AjusteStone & { apelido: string })[];
	status: "pendente" | "parcial" | "lancada" | "extrato";
};

const origemStone = (stoneCode: string, depositoId: string) => `${stoneCode}|${depositoId}`;
const arredondar = (v: number) => Math.round(v * 100) / 100;

/** Dias com depósito da Stone de `de` a `ate` (`YYYY-MM-DD`), mais recentes primeiro. */
export async function getDiasCartao(deParam: string, ate: string): Promise<DiaCartao[]> {
	const de = deParam < INICIO_CONCILIACAO ? INICIO_CONCILIACAO : deParam;
	if (ate < de) return [];
	const desde = somarDiasISO(de, -7);
	const [arquivos, receitas, parcelas] = await Promise.all([
		// Uma semana antes: o depósito de um fim de semana/feriado cai no banco depois.
		db.stone_arquivos.findMany({ where: { data: { gte: desde, lte: ate } } }),
		db.receitas.findMany({
			where: {
				data: { gte: dataDoDiaISO(de), lt: dataDoDiaISO(somarDiasISO(ate, 1)) },
				OR: [{ origem_stone: { not: null } }, { descricao: { startsWith: "RECEBIMENTO STONE" } }],
			},
			select: { valor: true, data: true, origem_stone: true },
		}),
		db.stone_parcelas.findMany({
			where: {
				OR: [{ previstaEm: { gte: desde, lte: ate } }, { pagaEm: { gte: desde, lte: ate } }],
			},
			select: { stoneCode: true, previstaEm: true, pagaEm: true, liquido: true, cancelada: true },
		}),
	]);

	// Parcelas por dia do banco. Cancelada que chegou a ser paga continua no
	// previsto: o estorno aparece depois, como desconto.
	const baixado = new Set(arquivos.map((a) => `${a.stoneCode}|${a.data}`));
	const previstoPorDia = new Map<string, number>();
	const pagasPorDia = new Map<string, number>();
	const naoPagoPorDia = new Map<string, number>();
	const somar = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
	for (const p of parcelas) {
		if (p.previstaEm >= desde && p.previstaEm <= ate && (!p.cancelada || p.pagaEm)) {
			const dia = diaNoBanco(p.previstaEm);
			somar(previstoPorDia, dia, p.liquido);
			if (!p.pagaEm && baixado.has(`${p.stoneCode}|${p.previstaEm}`)) somar(naoPagoPorDia, dia, p.liquido);
		}
		if (p.pagaEm && p.pagaEm >= desde && p.pagaEm <= ate) somar(pagasPorDia, diaNoBanco(p.pagaEm), p.liquido);
	}
	const ajustesPorDia = new Map<string, (AjusteStone & { apelido: string })[]>();

	const lancadas = new Set<string>();
	const extratoPorDia = new Map<string, number>();
	for (const r of receitas) {
		if (r.origem_stone) lancadas.add(r.origem_stone);
		else if (r.data) {
			const dia = r.data.toISOString().slice(0, 10);
			extratoPorDia.set(dia, (extratoPorDia.get(dia) ?? 0) + Number(r.valor || 0));
		}
	}

	const porDia = new Map<string, DepositoConciliacao[]>();
	for (const a of arquivos) {
		const dia = diaNoBanco(a.data);
		if (dia < de || dia > ate) continue;
		const m = MAQUINAS_STONE.find((x) => x.stoneCode === a.stoneCode);
		const apelido = m?.apelido ?? a.stoneCode;
		const ajustes = ajustesDoArquivo(a.ajustes);
		if (ajustes.length) {
			ajustesPorDia.set(dia, [...(ajustesPorDia.get(dia) ?? []), ...ajustes.map((x) => ({ ...x, apelido }))]);
		}
		const lista = porDia.get(dia) ?? [];
		for (const d of depositosDoArquivo(a.depositos)) {
			if (d.valor <= 0) continue;
			lista.push({
				...d,
				stoneCode: a.stoneCode,
				apelido,
				diaStone: a.data,
				lancada: lancadas.has(origemStone(a.stoneCode, d.id)),
			});
		}
		if (lista.length) porDia.set(dia, lista);
	}

	return [...porDia.entries()]
		.map(([dia, depositos]) => {
			const totalExtrato = arredondar(extratoPorDia.get(dia) ?? 0);
			const lancados = depositos.filter((d) => d.lancada).length;
			return {
				dia,
				depositos: depositos.sort(
					(a, b) => a.stoneCode.localeCompare(b.stoneCode) || b.valor - a.valor,
				),
				totalStone: arredondar(depositos.reduce((s, d) => s + d.valor, 0)),
				totalExtrato,
				previsto: arredondar(previstoPorDia.get(dia) ?? 0),
				pagas: arredondar(pagasPorDia.get(dia) ?? 0),
				naoPago: arredondar(naoPagoPorDia.get(dia) ?? 0),
				ajustes: ajustesPorDia.get(dia) ?? [],
				status:
					totalExtrato > 0
						? ("extrato" as const)
						: lancados === depositos.length
							? ("lancada" as const)
							: lancados > 0
								? ("parcial" as const)
								: ("pendente" as const),
			};
		})
		.sort((a, b) => b.dia.localeCompare(a.dia));
}

/** Lança as receitas dos depósitos de um dia que ainda não foram lançados. */
export async function confirmarDia(dia: string): Promise<number> {
	const [d] = await getDiasCartao(dia, dia);
	if (!d) throw new Error(`Sem depósito da Stone em ${dia}.`);
	if (d.status === "extrato") {
		throw new Error(`Os cartões de ${dia} já vieram pela importação do extrato.`);
	}
	const novos = d.depositos.filter((x) => !x.lancada);
	if (novos.length) {
		await db.receitas.createMany({
			data: novos.map((x) => ({
				forma: formaDaReceita(x.tipo),
				descricao: descricaoDaReceita(x.bandeira, x.tipo, x.stoneCode),
				valor: x.valor,
				data: dataDoDiaISO(dia),
				status: "recebido",
				origem_stone: origemStone(x.stoneCode, x.id),
			})),
		});
	}
	return novos.length;
}

// ---------------------------------------------------------------------------
// Conferência dos cartões: o que devia ter chegado e não chegou
// ---------------------------------------------------------------------------

export type ParcelaNaoPaga = {
	stoneCode: string;
	apelido: string;
	/** Dia previsto na Stone, `YYYY-MM-DD`. */
	previstaEm: string;
	/** Dia em que cairia no banco. */
	diaBanco: string;
	vendaEm: string | null;
	tipo: string | null;
	parcela: number;
	parcelas: number | null;
	bruto: number;
	liquido: number;
};

export type DiaVendaCartao = {
	dia: string;
	recepcao: number;
	recepcaoVendas: number;
	stone: number;
	stoneVendas: number;
	/** Recepção − Stone. */
	diferenca: number;
};

export type ConferenciaCartao = {
	naoPagas: ParcelaNaoPaga[];
	/** Por dia de venda, de `de` até o último arquivo baixado. */
	vendas: DiaVendaCartao[];
};

const diaBrasilia = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);

/**
 * Duas conferências, só com dados já baixados (igual ao brassacoAdm):
 * - parcelas que a Stone previu pagar num dia cujo arquivo já chegou e que não
 *   foram pagas (depósito que não caiu);
 * - por dia, as vendas de cartão lançadas no recepcao (`Recebivel`, soma das
 *   parcelas = valor da venda) contra as vendas que as maquininhas
 *   capturaram: venda passada sem lançar, lançada na forma errada, cancelada
 *   só de um lado…
 */
export async function getConferenciaCartao(
	deParam: string,
	ultimoDiaPorMaquina: Map<string, string | null>,
): Promise<ConferenciaCartao> {
	const de = deParam < INICIO_CONCILIACAO ? INICIO_CONCILIACAO : deParam;
	const naoPagas: ParcelaNaoPaga[] = [];
	for (const m of MAQUINAS_STONE) {
		const ultimo = ultimoDiaPorMaquina.get(m.stoneCode);
		if (!ultimo) continue;
		const parcelas = await db.stone_parcelas.findMany({
			where: { stoneCode: m.stoneCode, cancelada: false, pagaEm: null, previstaEm: { lte: ultimo } },
			orderBy: { previstaEm: "asc" },
		});
		for (const p of parcelas) {
			naoPagas.push({
				stoneCode: m.stoneCode,
				apelido: m.apelido,
				previstaEm: p.previstaEm,
				diaBanco: diaNoBanco(p.previstaEm),
				vendaEm: p.capturaEm ? diaBrasilia(p.capturaEm) : null,
				tipo: p.tipo,
				parcela: p.parcela,
				parcelas: p.parcelas,
				bruto: p.bruto,
				liquido: p.liquido,
			});
		}
	}

	const ultimos = [...ultimoDiaPorMaquina.values()].filter((x): x is string => Boolean(x)).sort();
	const ate = ultimos[ultimos.length - 1];
	const vendas: DiaVendaCartao[] = [];
	if (ate && ate >= de) {
		const inicio = new Date(`${de}T03:00:00.000Z`);
		const fim = new Date(`${somarDiasISO(ate, 1)}T03:00:00.000Z`);
		const [doRecepcao, daStone] = await Promise.all([
			db.$runCommandRaw({
				aggregate: "Recebivel",
				pipeline: [
					{
						$match: {
							formaPagamento: { $in: ["cartao_credito", "cartao_debito"] },
							status: { $ne: "cancelado" },
							dataVenda: { $gte: { $date: inicio.toISOString() }, $lt: { $date: fim.toISOString() } },
						},
					},
					{
						$group: {
							_id: { $dateToString: { format: "%Y-%m-%d", date: "$dataVenda", timezone: "America/Sao_Paulo" } },
							bruto: { $sum: "$valorBrutoCentavos" },
							vendas: { $addToSet: { $ifNull: ["$vendaId", "$evoIdSale"] } },
						},
					},
				],
				cursor: { batchSize: 10_000 },
				// biome-ignore lint: o tipo do Prisma não aceita o pipeline genérico.
			} as any) as unknown as Promise<{
				cursor: { firstBatch: { _id: string; bruto: number; vendas: unknown[] }[] };
			}>,
			db.stone_parcelas.findMany({
				where: { cancelada: false, capturaEm: { gte: inicio, lt: fim } },
				select: { chave: true, capturaEm: true, bruto: true },
			}),
		]);
		const porDia = new Map<string, DiaVendaCartao>();
		const linha = (dia: string) => {
			let l = porDia.get(dia);
			if (!l) {
				l = { dia, recepcao: 0, recepcaoVendas: 0, stone: 0, stoneVendas: 0, diferenca: 0 };
				porDia.set(dia, l);
			}
			return l;
		};
		for (const r of doRecepcao.cursor.firstBatch) {
			const l = linha(r._id);
			l.recepcao += r.bruto / 100;
			l.recepcaoVendas += r.vendas.length;
		}
		const contadas = new Set<string>();
		for (const p of daStone) {
			if (!p.capturaEm) continue;
			const l = linha(diaBrasilia(p.capturaEm));
			l.stone += p.bruto; // soma das parcelas = valor da venda
			if (!contadas.has(p.chave)) {
				contadas.add(p.chave);
				l.stoneVendas++;
			}
		}
		for (const l of porDia.values()) {
			l.recepcao = arredondar(l.recepcao);
			l.stone = arredondar(l.stone);
			l.diferenca = arredondar(l.recepcao - l.stone);
			vendas.push(l);
		}
	}
	return { naoPagas, vendas: vendas.sort((a, b) => b.dia.localeCompare(a.dia)) };
}
