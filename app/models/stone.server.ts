import { db } from "~/db.server";
import { CARTEIRAS_STONE, INICIO_DOWNLOAD_STONE, MAQUINAS_STONE, type TipoCartao } from "~/lib/stone";
import { hojeDataCivilUTC, horaBrasil, somarDiasISO } from "~/lib/despesas-calendar";

/**
 * API de Conciliação da Stone (acesso de cliente, só leitura).
 *
 * A Stone publica um arquivo por máquina (StoneCode) e por dia, liberado a
 * partir das 5h do dia seguinte. Cada arquivo traz:
 * - `payments`: os depósitos que a Stone fez no banco naquele dia (é o que a
 *   Conciliação lança como receita);
 * - `financialTransactions`: as vendas capturadas no dia, com o líquido e a
 *   data prevista de cada parcela;
 * - `financialTransactionsAccounts`: as parcelas PAGAS no dia.
 * Baixamos os dias em ordem, sem buracos, desde `INICIO_DOWNLOAD_STONE`, e
 * gravamos um registro por máquina e dia em `stone_arquivos` e uma linha por
 * parcela em `stone_parcelas`. Baixar de novo o mesmo dia não duplica nada.
 *
 * Mesma integração do brassacoAdm (app/models/stone.server.ts).
 */

const BASE_URL = "https://conciliation.stone.com.br/v2/merchant";

export type DepositoStone = {
	id: string;
	valor: number;
	walletTypeId: string | null;
	bandeira: string | null;
	tipo: TipoCartao;
	banco: string | null;
	agencia: string | null;
	conta: string | null;
};

type PagamentoArquivo = {
	id?: string | number;
	walletTypeId?: string | number;
	totalAmount?: string | number;
	favoredBankAccount?: { bankCode?: string; bankBranch?: string; bankAccountNumber?: string };
};

type ParcelaArquivo = {
	installmentNumber?: number | string;
	grossAmount?: string;
	netAmount?: string;
	previsionPaymentDate?: string;
	originalPaymentDate?: string;
	paymentDate?: string;
	paymentId?: string | number;
};

type CancelamentoArquivo = {
	installmentNumber?: string | number;
	returnedAmount?: string;
	billing?: { chargedAmount?: string; chargeDate?: string };
};

type EventoArquivo = { description?: string; type?: number; amount?: string; paymentDate?: string };

type TransacaoArquivo = {
	events?: Record<string, number | string>;
	cancellations?: CancelamentoArquivo[];
	chargebacks?: CancelamentoArquivo[];
	acquirerTransactionKey?: string;
	captureLocalDateTime?: string;
	accountType?: string;
	numberOfInstallments?: string;
	installments?: ParcelaArquivo[];
};

type ArquivoConciliacao = {
	payments?: PagamentoArquivo[];
	financialTransactions?: TransacaoArquivo[];
	financialTransactionsAccounts?: TransacaoArquivo[];
	financialEventAccounts?: EventoArquivo[];
};

export type AjusteStone = {
	tipo: "cancelamento" | "chargeback" | "ajuste";
	descricao: string;
	/** Negativo = descontado do depósito. */
	valor: number;
	chave: string | null;
	parcela: number | null;
	/** Dia da venda, `YYYY-MM-DD`. */
	vendaEm: string | null;
};

const NOMES_EVENTO: Record<string, string> = {
	CrossBalance: "Ajuste entre carteiras (crédito/débito)",
};

/**
 * Cancelamentos e chargebacks cobrados no dia (a Stone desconta do depósito a
 * parcela que já tinha repassado) e os outros eventos financeiros. Medido em
 * dez/2026: depósito = parcelas pagas + a soma destes valores, ao centavo.
 */
function lerAjustes(arquivo: ArquivoConciliacao, dia: string): AjusteStone[] {
	const ajustes: AjusteStone[] = [];
	for (const t of arquivo.financialTransactionsAccounts ?? []) {
		const vendaEm = diaStone(t.captureLocalDateTime);
		for (const [tipo, lista] of [
			["cancelamento", t.cancellations],
			["chargeback", t.chargebacks],
		] as const) {
			for (const c of lista ?? []) {
				if (diaStone(c.billing?.chargeDate) !== dia) continue;
				const valor = numero(c.billing?.chargedAmount);
				if (!valor) continue;
				const parcela = numero(c.installmentNumber) || null;
				ajustes.push({
					tipo,
					descricao: `${tipo === "cancelamento" ? "Cancelamento" : "Chargeback"} da venda de ${
						vendaEm ? vendaEm.split("-").reverse().join("/") : "?"
					}${parcela ? `, parcela ${parcela}` : ""}`,
					valor: -valor,
					chave: t.acquirerTransactionKey ?? null,
					parcela,
					vendaEm,
				});
			}
		}
	}
	for (const e of arquivo.financialEventAccounts ?? []) {
		const valor = numero(e.amount);
		if (!valor) continue;
		ajustes.push({
			tipo: "ajuste",
			descricao: NOMES_EVENTO[e.description ?? ""] ?? e.description ?? "Ajuste da Stone",
			valor,
			chave: null,
			parcela: null,
			vendaEm: null,
		});
	}
	return ajustes;
}

/** Ajustes gravados de um arquivo (o campo é Json no banco). */
export function ajustesDoArquivo(json: unknown): AjusteStone[] {
	return Array.isArray(json) ? (json as AjusteStone[]) : [];
}

function numero(v: string | number | undefined | null) {
	const n = Number(v ?? 0);
	return Number.isFinite(n) ? n : 0;
}

function chaveStone() {
	return process.env.STONE_KEY?.trim() || null;
}

/** Último dia cujo arquivo já deve estar disponível: ontem depois das 5h, senão anteontem. */
function ultimoDiaDisponivel(): string {
	const hoje = hojeDataCivilUTC().toISOString().slice(0, 10);
	return somarDiasISO(hoje, horaBrasil() >= 5 ? -1 : -2);
}

/** `YYYYMMDDhhmmss` em horário de Brasília → instante UTC. */
function instanteStone(valor: string | undefined): Date | null {
	if (!valor || !/^\d{14}$/.test(valor)) return null;
	const n = (i: number, t: number) => Number(valor.slice(i, i + t));
	return new Date(Date.UTC(n(0, 4), n(4, 2) - 1, n(6, 2), n(8, 2) + 3, n(10, 2), n(12, 2)));
}

function tipoPelaConta(accountType: string | undefined): string | null {
	return accountType === "1" ? "debito" : accountType === "2" ? "credito" : null;
}

/** `YYYYMMDD...` → `YYYY-MM-DD`. */
function diaStone(valor: string | undefined): string | null {
	if (!valor || !/^\d{8}/.test(valor)) return null;
	return `${valor.slice(0, 4)}-${valor.slice(4, 6)}-${valor.slice(6, 8)}`;
}

/**
 * Carteira que não está no mapa: o tipo sai do prazo das parcelas pagas nesse
 * depósito. Débito cai em D+1; até 3 dias entre a venda e o pagamento é débito.
 */
function tipoPeloPrazo(arquivo: ArquivoConciliacao, pagamentoId: string): TipoCartao {
	for (const t of arquivo.financialTransactionsAccounts ?? []) {
		const captura = diaStone(t.captureLocalDateTime);
		for (const p of t.installments ?? []) {
			if (String(p.paymentId ?? "") !== pagamentoId) continue;
			const pago = diaStone(p.paymentDate);
			if (!captura || !pago) continue;
			const dias = (Date.parse(pago) - Date.parse(captura)) / 86_400_000;
			return dias <= 3 ? "debito" : "credito";
		}
	}
	return "credito";
}

function lerDepositos(arquivo: ArquivoConciliacao): DepositoStone[] {
	return (arquivo.payments ?? []).map((p) => {
		const id = String(p.id ?? "");
		const walletTypeId = p.walletTypeId != null ? String(p.walletTypeId) : null;
		const carteira = walletTypeId ? CARTEIRAS_STONE[walletTypeId] : undefined;
		return {
			id,
			valor: numero(p.totalAmount),
			walletTypeId,
			bandeira: carteira?.bandeira ?? null,
			tipo: carteira?.tipo ?? tipoPeloPrazo(arquivo, id),
			banco: p.favoredBankAccount?.bankCode ?? null,
			agencia: p.favoredBankAccount?.bankBranch ?? null,
			conta: p.favoredBankAccount?.bankAccountNumber ?? null,
		};
	});
}

type ResultadoDownload = { ok: true; arquivo: ArquivoConciliacao } | { ok: false; mensagem: string };

async function baixarArquivo(stoneCode: string, chave: string, dia: string): Promise<ResultadoDownload> {
	let res: Response;
	try {
		res = await fetch(`${BASE_URL}/${stoneCode}/conciliation-file/${dia.replaceAll("-", "")}?layout=2.4`, {
			headers: {
				Authorization: `Basic ${Buffer.from(`${chave}:`).toString("base64")}`,
				"x-user-type": "client",
				Accept: "application/json",
				"Accept-Encoding": "gzip",
			},
			signal: AbortSignal.timeout(120_000),
		});
	} catch (e) {
		return { ok: false, mensagem: `falha de conexão (${e instanceof Error ? e.message : String(e)})` };
	}
	if (res.ok) return { ok: true, arquivo: (await res.json()) as ArquivoConciliacao };
	const corpo = (await res.text()).split(chave).join("[chave]").slice(0, 200);
	return { ok: false, mensagem: `HTTP ${res.status} ${corpo}` };
}

type NovaParcela = {
	stoneCode: string;
	chave: string;
	parcela: number;
	parcelas: number | null;
	tipo: string | null;
	capturaEm: Date | null;
	bruto: number;
	liquido: number;
	previstaEm: string;
	pagaEm: string | null;
	pagamentoId: string | null;
	cancelada: boolean;
};

/** Grava as parcelas capturadas, as pagas e os cancelamentos do arquivo (igual ao brassacoAdm). */
async function gravarParcelas(stoneCode: string, arquivo: ArquivoConciliacao) {
	const novas = new Map<string, NovaParcela>();
	const pagamentos = new Map<string, { pagaEm: string; pagamentoId: string | null; base: NovaParcela }>();
	/** Chargeback: a venda inteira deixa de ser esperada. */
	const chargebacks = new Set<string>();
	/** Cancelamento: bruto devolvido por parcela. Total ou parcial decide-se depois. */
	const devolucoes = new Map<string, Map<number, number>>();

	for (const t of arquivo.financialTransactions ?? []) {
		const chave = t.acquirerTransactionKey;
		if (!chave) continue;
		if (numero(t.events?.chargebacks) > 0) chargebacks.add(chave);
		for (const c of t.cancellations ?? []) {
			const parcela = numero(c.installmentNumber) || 1;
			const porParcela = devolucoes.get(chave) ?? new Map<number, number>();
			porParcela.set(parcela, (porParcela.get(parcela) ?? 0) + numero(c.returnedAmount));
			devolucoes.set(chave, porParcela);
		}
		if (numero(t.events?.captures) <= 0) continue;
		for (const p of t.installments ?? []) {
			// Venda cancelada no mesmo dia vem só com a data original.
			const previstaEm = diaStone(p.previsionPaymentDate ?? p.originalPaymentDate);
			if (!previstaEm) continue;
			const parcela = numero(p.installmentNumber) || 1;
			novas.set(`${chave}#${parcela}`, {
				stoneCode,
				chave,
				parcela,
				parcelas: numero(t.numberOfInstallments) || null,
				tipo: tipoPelaConta(t.accountType),
				capturaEm: instanteStone(t.captureLocalDateTime),
				bruto: numero(p.grossAmount),
				liquido: numero(p.netAmount),
				previstaEm,
				pagaEm: null,
				pagamentoId: null,
				cancelada: false,
			});
		}
	}

	for (const t of arquivo.financialTransactionsAccounts ?? []) {
		const chave = t.acquirerTransactionKey;
		if (!chave) continue;
		for (const p of t.installments ?? []) {
			const pagaEm = diaStone(p.paymentDate);
			if (!pagaEm) continue;
			const parcela = numero(p.installmentNumber) || 1;
			pagamentos.set(`${chave}#${parcela}`, {
				pagaEm,
				pagamentoId: p.paymentId != null ? String(p.paymentId) : null,
				// Venda de antes do primeiro arquivo baixado: a parcela nasce no pagamento.
				base: {
					stoneCode,
					chave,
					parcela,
					parcelas: null,
					tipo: null,
					capturaEm: instanteStone(t.captureLocalDateTime),
					bruto: numero(p.grossAmount),
					liquido: numero(p.netAmount),
					previstaEm: diaStone(p.originalPaymentDate) ?? pagaEm,
					pagaEm: null,
					pagamentoId: null,
					cancelada: false,
				},
			});
		}
	}

	const chaves = [
		...new Set([
			...[...novas.values()].map((n) => n.chave),
			...[...pagamentos.values()].map((p) => p.base.chave),
			...chargebacks,
			...devolucoes.keys(),
		]),
	];
	const existentes = chaves.length
		? await db.stone_parcelas.findMany({
				where: { stoneCode, chave: { in: chaves } },
				select: { id: true, chave: true, parcela: true },
			})
		: [];
	const idPorChave = new Map(existentes.map((e) => [`${e.chave}#${e.parcela}`, e.id]));

	const criar: NovaParcela[] = [];
	for (const [k, nova] of novas) if (!idPorChave.has(k)) criar.push(nova);
	for (const [k, pg] of pagamentos) {
		const id = idPorChave.get(k);
		if (id) {
			await db.stone_parcelas.update({ where: { id }, data: { pagaEm: pg.pagaEm, pagamentoId: pg.pagamentoId } });
			continue;
		}
		const pendente = criar.find((c) => `${c.chave}#${c.parcela}` === k);
		if (pendente) Object.assign(pendente, { pagaEm: pg.pagaEm, pagamentoId: pg.pagamentoId });
		else criar.push({ ...pg.base, pagaEm: pg.pagaEm, pagamentoId: pg.pagamentoId });
	}
	if (criar.length) await db.stone_parcelas.createMany({ data: criar });
	if (chargebacks.size) {
		await db.stone_parcelas.updateMany({
			where: { stoneCode, chave: { in: [...chargebacks] } },
			data: { cancelada: true },
		});
	}
	// Cancelamento: grava o devolvido em cada parcela; só é "cancelada" a venda
	// devolvida por inteiro. No parcial (ex.: R$ 240 de uma venda de R$ 1.680) a
	// venda continua, com valor menor.
	for (const [chave, porParcela] of devolucoes) {
		const parcelas = await db.stone_parcelas.findMany({
			where: { stoneCode, chave },
			select: { id: true, parcela: true, bruto: true },
		});
		if (!parcelas.length) continue;
		const bruto = parcelas.reduce((s, p) => s + p.bruto, 0);
		const devolvido = [...porParcela.values()].reduce((s, v) => s + v, 0);
		if (devolvido >= bruto - 0.01) {
			await db.stone_parcelas.updateMany({ where: { stoneCode, chave }, data: { cancelada: true } });
			continue;
		}
		for (const p of parcelas) {
			const v = porParcela.get(p.parcela);
			if (v) await db.stone_parcelas.update({ where: { id: p.id }, data: { devolvido: v } });
		}
	}
}

async function gravarArquivo(stoneCode: string, dia: string, arquivo: ArquivoConciliacao) {
	await gravarParcelas(stoneCode, arquivo);
	const registro = {
		stoneCode,
		data: dia,
		baixadoEm: new Date(),
		depositos: lerDepositos(arquivo),
		ajustes: lerAjustes(arquivo, dia),
		comParcelas: true,
	};
	const anterior = await db.stone_arquivos.findFirst({ where: { stoneCode, data: dia } });
	if (anterior) await db.stone_arquivos.update({ where: { id: anterior.id }, data: registro });
	else await db.stone_arquivos.create({ data: registro });
}

/** Dias que faltam baixar de uma máquina, em ordem, até o último disponível (preenche buracos). */
async function diasPendentes(stoneCode: string): Promise<string[]> {
	const fim = ultimoDiaDisponivel();
	const baixados = await db.stone_arquivos.findMany({
		where: { stoneCode, data: { gte: INICIO_DOWNLOAD_STONE, lte: fim } },
		select: { data: true, comParcelas: true, ajustes: true },
	});
	// Arquivo baixado antes de existirem parcelas e ajustes é baixado de novo.
	const jaTem = new Set(baixados.filter((b) => b.comParcelas && b.ajustes != null).map((b) => b.data));
	const dias: string[] = [];
	for (let d = INICIO_DOWNLOAD_STONE; d <= fim; d = somarDiasISO(d, 1)) if (!jaTem.has(d)) dias.push(d);
	return dias;
}

export type StatusMaquinaStone = {
	stoneCode: string;
	apelido: string;
	/** Último dia baixado, `YYYY-MM-DD`. */
	ultimoDia: string | null;
	pendentes: number;
};

export async function statusStone(): Promise<{ temChave: boolean; maquinas: StatusMaquinaStone[] }> {
	const temChave = Boolean(chaveStone());
	const maquinas = await Promise.all(
		MAQUINAS_STONE.map(async (m) => {
			const ultimo = await db.stone_arquivos.findFirst({
				where: { stoneCode: m.stoneCode },
				orderBy: { data: "desc" },
				select: { data: true },
			});
			return {
				stoneCode: m.stoneCode,
				apelido: m.apelido,
				ultimoDia: ultimo?.data ?? null,
				pendentes: temChave ? (await diasPendentes(m.stoneCode)).length : 0,
			};
		}),
	);
	return { temChave, maquinas };
}

export type ResultadoSincronizacao = { baixados: number; restantes: number; erros: string[] };

let emAndamento: Promise<ResultadoSincronizacao> | null = null;

/** Baixa os arquivos que faltam, no máximo `limite` por chamada. Uma sincronização por vez. */
export function sincronizarStone(limite = 30): Promise<ResultadoSincronizacao> {
	emAndamento ??= executarSincronizacao(limite).finally(() => {
		emAndamento = null;
	});
	return emAndamento;
}

async function executarSincronizacao(limite: number): Promise<ResultadoSincronizacao> {
	const resultado: ResultadoSincronizacao = { baixados: 0, restantes: 0, erros: [] };
	const chave = chaveStone();
	if (!chave) {
		resultado.erros.push("STONE_KEY não configurada no servidor.");
		return resultado;
	}
	for (const m of MAQUINAS_STONE) {
		const dias = await diasPendentes(m.stoneCode);
		for (const [i, dia] of dias.entries()) {
			if (resultado.baixados >= limite) {
				resultado.restantes += dias.length - i;
				break;
			}
			const r = await baixarArquivo(m.stoneCode, chave, dia);
			if (!r.ok) {
				// Para nesta máquina para não deixar buraco; tenta de novo na próxima vez.
				resultado.erros.push(`${m.apelido} ${dia}: ${r.mensagem}`);
				resultado.restantes += dias.length - i;
				break;
			}
			await gravarArquivo(m.stoneCode, dia, r.arquivo);
			resultado.baixados += 1;
		}
	}
	return resultado;
}

/** Depósitos gravados de um arquivo (o campo é Json no banco). */
export function depositosDoArquivo(json: unknown): DepositoStone[] {
	if (!Array.isArray(json)) return [];
	return json.map((d) => ({
		id: String(d?.id ?? ""),
		valor: numero(d?.valor),
		walletTypeId: d?.walletTypeId ?? null,
		bandeira: d?.bandeira ?? null,
		tipo: d?.tipo === "debito" ? "debito" : "credito",
		banco: d?.banco ?? null,
		agencia: d?.agencia ?? null,
		conta: d?.conta ?? null,
	}));
}
