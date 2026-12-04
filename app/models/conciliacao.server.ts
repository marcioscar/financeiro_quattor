import { db } from "~/db.server";
import { dataDoDiaISO, somarDiasISO } from "~/lib/despesas-calendar";
import {
	INICIO_CONCILIACAO,
	MAQUINAS_STONE,
	descricaoDaReceita,
	diaNoBanco,
	formaDaReceita,
} from "~/lib/stone";
import { depositosDoArquivo, type DepositoStone } from "~/models/stone.server";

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
	status: "pendente" | "parcial" | "lancada" | "extrato";
};

const origemStone = (stoneCode: string, depositoId: string) => `${stoneCode}|${depositoId}`;
const arredondar = (v: number) => Math.round(v * 100) / 100;

/** Dias com depósito da Stone de `de` a `ate` (`YYYY-MM-DD`), mais recentes primeiro. */
export async function getDiasCartao(deParam: string, ate: string): Promise<DiaCartao[]> {
	const de = deParam < INICIO_CONCILIACAO ? INICIO_CONCILIACAO : deParam;
	if (ate < de) return [];
	const [arquivos, receitas] = await Promise.all([
		// Uma semana antes: o depósito de um fim de semana/feriado cai no banco depois.
		db.stone_arquivos.findMany({ where: { data: { gte: somarDiasISO(de, -7), lte: ate } } }),
		db.receitas.findMany({
			where: {
				data: { gte: dataDoDiaISO(de), lt: dataDoDiaISO(somarDiasISO(ate, 1)) },
				OR: [{ origem_stone: { not: null } }, { descricao: { startsWith: "RECEBIMENTO STONE" } }],
			},
			select: { valor: true, data: true, origem_stone: true },
		}),
	]);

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
		const lista = porDia.get(dia) ?? [];
		for (const d of depositosDoArquivo(a.depositos)) {
			if (d.valor <= 0) continue;
			lista.push({
				...d,
				stoneCode: a.stoneCode,
				apelido: m?.apelido ?? a.stoneCode,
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
