import { db } from "~/db.server";
import { CARTEIRAS_STONE, INICIO_DOWNLOAD_STONE, MAQUINAS_STONE, type TipoCartao } from "~/lib/stone";
import { hojeDataCivilUTC, horaBrasil, somarDiasISO } from "~/lib/despesas-calendar";

/**
 * API de Conciliação da Stone (acesso de cliente, só leitura).
 *
 * A Stone publica um arquivo por máquina (StoneCode) e por dia, liberado a
 * partir das 5h do dia seguinte. Daqui só interessa `payments`: os depósitos
 * que a Stone fez no banco naquele dia. Baixamos os dias em ordem, sem
 * buracos, desde `INICIO_DOWNLOAD_STONE`, e gravamos um registro por máquina e
 * dia em `stone_arquivos`. Baixar de novo o mesmo dia só atualiza o registro.
 *
 * Mesma integração do brassacoAdm (app/models/stone.server.ts), reduzida aos
 * depósitos.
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

type TransacaoPaga = {
	captureLocalDateTime?: string;
	installments?: { paymentId?: string | number; paymentDate?: string }[];
};

type ArquivoConciliacao = {
	payments?: PagamentoArquivo[];
	financialTransactionsAccounts?: TransacaoPaga[];
};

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

async function gravarArquivo(stoneCode: string, dia: string, arquivo: ArquivoConciliacao) {
	const registro = { stoneCode, data: dia, baixadoEm: new Date(), depositos: lerDepositos(arquivo) };
	const anterior = await db.stone_arquivos.findFirst({ where: { stoneCode, data: dia } });
	if (anterior) await db.stone_arquivos.update({ where: { id: anterior.id }, data: registro });
	else await db.stone_arquivos.create({ data: registro });
}

/** Dias que faltam baixar de uma máquina, em ordem, até o último disponível (preenche buracos). */
async function diasPendentes(stoneCode: string): Promise<string[]> {
	const fim = ultimoDiaDisponivel();
	const baixados = await db.stone_arquivos.findMany({
		where: { stoneCode, data: { gte: INICIO_DOWNLOAD_STONE, lte: fim } },
		select: { data: true },
	});
	const jaTem = new Set(baixados.map((b) => b.data));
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
