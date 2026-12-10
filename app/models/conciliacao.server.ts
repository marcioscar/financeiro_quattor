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

/** Uma venda de cartão: na recepção (soma das vendas com o mesmo código da Stone) ou na maquininha. */
export type VendaCartao = {
	/** Código da transação na Stone (`stoneId` no recepcao, `acquirerTransactionKey` na Stone). */
	codigo: string | null;
	/** Dia da venda em Brasília, `YYYY-MM-DD`. */
	dia: string;
	/** `HH:MM` em Brasília. */
	hora: string;
	valor: number;
	parcelas: number | null;
	tipo: "credito" | "debito" | null;
	/** Aluno(s), só nas vendas da recepção. */
	alunos: string[];
	/** Só nas vendas da Stone: qual maquininha. */
	apelido: string | null;
};

export type ConferenciaVendas = {
	/** Vendas que batem (mesmo código e mesmo valor). */
	batem: number;
	/** Mesmo código, mas lançada na recepção em outro dia: bate, só informa. */
	outroDia: { recepcao: VendaCartao; stone: VendaCartao }[];
	/** Mesmo valor e dia (±1), mas código diferente na recepção: bate, vale corrigir o código. */
	codigoDiferente: { recepcao: VendaCartao; stone: VendaCartao }[];
	/** Mesmo código e valor diferente. */
	valorDiferente: { recepcao: VendaCartao; stone: VendaCartao }[];
	/** Lançada como cartão na recepção e sem venda na maquininha. */
	soRecepcao: VendaCartao[];
	/** Passou na maquininha e não tem venda de cartão na recepção. */
	soStone: VendaCartao[];
	/** Vendas sem par que o usuário já explicou: fora do alerta. */
	justificadas: VendaJustificada[];
};

export type LadoVenda = "stone" | "recepcao";
export type VendaJustificada = { id: string; lado: LadoVenda; justificativa: string; venda: VendaCartao };

export type ConferenciaCartao = {
	naoPagas: ParcelaNaoPaga[];
	vendas: ConferenciaVendas;
};

const diaBrasilia = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const horaBrasilia = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(11, 16);

type RecebivelVenda = {
	_id: string | null;
	dataVenda: { $date: string } | string;
	bruto: number;
	parcelas: number | null;
	forma: string;
	alunos: { nome?: string; sobrenome?: string | null }[][];
};

/** Diferença em dias entre duas datas `YYYY-MM-DD`. */
function distanciaDias(a: string, b: string) {
	return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

/**
 * Casa as vendas de cartão da recepção (`Recebivel`) com as capturas das
 * maquininhas (`stone_parcelas`) pelo código da transação na Stone, que a
 * recepção grava em `stoneId`. Venda passada num dia e lançada no outro casa do
 * mesmo jeito. O que sobra é casado por valor e dia (±1), para pegar código
 * digitado errado; o resto é o que está só de um lado.
 * Só entram vendas de `de` até `ate` (último arquivo baixado), com uma semana a
 * mais para trás na busca, para achar o par de uma venda lançada depois.
 */
async function conferirVendas(de: string, ate: string): Promise<ConferenciaVendas> {
	const inicio = new Date(`${somarDiasISO(de, -7)}T03:00:00.000Z`);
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
					// Uma venda da recepção = suas parcelas; mais de uma venda pode
					// ter o mesmo código (dois alunos no mesmo cartão).
					$group: {
						_id: { venda: { $ifNull: ["$vendaId", "$_id"] }, codigo: "$stoneId" },
						dataVenda: { $min: "$dataVenda" },
						bruto: { $sum: "$valorBrutoCentavos" },
						parcelas: { $max: "$totalParcelas" },
						forma: { $first: "$formaPagamento" },
						alunoId: { $first: "$alunoId" },
					},
				},
				{ $lookup: { from: "Aluno", localField: "alunoId", foreignField: "_id", as: "aluno" } },
				{
					$group: {
						_id: { $ifNull: ["$_id.codigo", { $toString: "$_id.venda" }] },
						temCodigo: { $max: { $cond: [{ $ifNull: ["$_id.codigo", false] }, true, false] } },
						dataVenda: { $min: "$dataVenda" },
						bruto: { $sum: "$bruto" },
						parcelas: { $max: "$parcelas" },
						forma: { $first: "$forma" },
						alunos: { $push: { $map: { input: "$aluno", in: { nome: "$$this.nome", sobrenome: "$$this.sobrenome" } } } },
					},
				},
			],
			cursor: { batchSize: 10_000 },
			// biome-ignore lint: o tipo do Prisma não aceita o pipeline genérico.
		} as any) as unknown as Promise<{
			cursor: { firstBatch: (Omit<RecebivelVenda, "_id"> & { _id: string; temCodigo: boolean })[] };
		}>,
		db.stone_parcelas.findMany({
			where: { cancelada: false, capturaEm: { gte: inicio, lt: fim } },
			select: { stoneCode: true, chave: true, capturaEm: true, bruto: true, devolvido: true, parcelas: true, tipo: true },
		}),
	]);

	const recepcao: VendaCartao[] = doRecepcao.cursor.firstBatch.map((r) => {
		const quando = new Date(typeof r.dataVenda === "string" ? r.dataVenda : r.dataVenda.$date);
		return {
			codigo: r.temCodigo ? r._id : null,
			dia: diaBrasilia(quando),
			hora: horaBrasilia(quando),
			valor: arredondar(r.bruto / 100),
			parcelas: r.parcelas,
			tipo: r.forma === "cartao_debito" ? "debito" : "credito",
			alunos: r.alunos
				.flat()
				.map((a) => [a.nome, a.sobrenome].filter(Boolean).join(" "))
				.filter(Boolean),
			apelido: null,
		};
	});

	const porChave = new Map<string, VendaCartao>();
	for (const p of daStone) {
		if (!p.capturaEm) continue;
		let v = porChave.get(p.chave);
		if (!v) {
			v = {
				codigo: p.chave,
				dia: diaBrasilia(p.capturaEm),
				hora: horaBrasilia(p.capturaEm),
				valor: 0,
				parcelas: p.parcelas,
				tipo: p.tipo === "debito" ? "debito" : "credito",
				alunos: [],
				apelido: MAQUINAS_STONE.find((m) => m.stoneCode === p.stoneCode)?.apelido ?? p.stoneCode,
			};
			porChave.set(p.chave, v);
		}
		v.valor += p.bruto - (p.devolvido ?? 0); // soma das parcelas = valor da venda, menos o cancelado
	}
	for (const v of porChave.values()) v.valor = arredondar(v.valor);

	const noPeriodo = (v: VendaCartao) => v.dia >= de && v.dia <= ate;
	const r: ConferenciaVendas = {
		batem: 0,
		outroDia: [],
		codigoDiferente: [],
		valorDiferente: [],
		soRecepcao: [],
		soStone: [],
		justificadas: [],
	};

	const restoRecepcao: VendaCartao[] = [];
	const usadas = new Set<string>();
	for (const v of recepcao) {
		const s = v.codigo ? porChave.get(v.codigo) : undefined;
		if (!s) {
			restoRecepcao.push(v);
			continue;
		}
		usadas.add(s.codigo as string);
		if (!noPeriodo(v) && !noPeriodo(s)) continue;
		if (Math.abs(v.valor - s.valor) >= 0.01) r.valorDiferente.push({ recepcao: v, stone: s });
		else if (v.dia !== s.dia) r.outroDia.push({ recepcao: v, stone: s });
		else r.batem++;
	}
	const restoStone = [...porChave.values()].filter((s) => !usadas.has(s.codigo as string));

	// Código errado ou ausente na recepção: casa por valor, tipo e dia (±1).
	for (const v of restoRecepcao) {
		const i = restoStone.findIndex(
			(s) => Math.abs(s.valor - v.valor) < 0.01 && s.tipo === v.tipo && distanciaDias(s.dia, v.dia) <= 1,
		);
		if (i >= 0) {
			const [s] = restoStone.splice(i, 1);
			if (noPeriodo(v) || noPeriodo(s)) r.codigoDiferente.push({ recepcao: v, stone: s });
		} else if (noPeriodo(v)) {
			r.soRecepcao.push(v);
		}
	}
	r.soStone = restoStone.filter(noPeriodo);

	// As explicadas pelo usuário saem do alerta.
	const codigos = [...r.soStone, ...r.soRecepcao].flatMap((v) => (v.codigo ? [v.codigo] : []));
	if (codigos.length) {
		const salvas = await db.stone_vendas_justificadas.findMany({ where: { codigo: { in: codigos } } });
		const separar = (lista: VendaCartao[], lado: LadoVenda) =>
			lista.filter((v) => {
				const j = salvas.find((s) => s.lado === lado && s.codigo === v.codigo);
				if (j) r.justificadas.push({ id: j.id, lado, justificativa: j.justificativa, venda: v });
				return !j;
			});
		r.soStone = separar(r.soStone, "stone");
		r.soRecepcao = separar(r.soRecepcao, "recepcao");
	}

	const ordem = (a: VendaCartao, b: VendaCartao) => `${b.dia}${b.hora}`.localeCompare(`${a.dia}${a.hora}`);
	r.soRecepcao.sort(ordem);
	r.soStone.sort(ordem);
	r.justificadas.sort((a, b) => ordem(a.venda, b.venda));
	for (const l of [r.outroDia, r.codigoDiferente, r.valorDiferente]) l.sort((a, b) => ordem(a.stone, b.stone));
	return r;
}

/**
 * Duas conferências, só com dados já baixados (igual ao brassacoAdm):
 * - parcelas que a Stone previu pagar num dia cujo arquivo já chegou e que não
 *   foram pagas (depósito que não caiu);
 * - as vendas de cartão da recepção casadas uma a uma com as das maquininhas,
 *   pelo código da Stone (ver `conferirVendas`).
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

	// Só até o último dia que as duas maquininhas já têm arquivo.
	const ultimos = [...ultimoDiaPorMaquina.values()].filter((x): x is string => Boolean(x)).sort();
	const ate = ultimos[0];
	const vendas =
		ate && ate >= de
			? await conferirVendas(de, ate)
			: { batem: 0, outroDia: [], codigoDiferente: [], valorDiferente: [], soRecepcao: [], soStone: [], justificadas: [] };
	return { naoPagas, vendas };
}

/** Marca uma venda sem par como explicada (uma por lado e código). */
export async function justificarVenda(dados: {
	lado: LadoVenda;
	codigo: string;
	justificativa: string;
	dia: string;
	valor: number;
}) {
	if (dados.lado !== "stone" && dados.lado !== "recepcao") throw new Error("Lado inválido");
	if (!dados.codigo) throw new Error("Só dá para justificar venda com código da Stone");
	if (!dados.justificativa) throw new Error("Escreva a justificativa");
	await db.stone_vendas_justificadas.deleteMany({ where: { lado: dados.lado, codigo: dados.codigo } });
	await db.stone_vendas_justificadas.create({ data: dados });
}

export async function desfazerJustificativa(id: string) {
	await db.stone_vendas_justificadas.delete({ where: { id } });
}
