/**
 * Integração com a API EVO (W12) para dados de membros/alunos.
 * - activeclients: Excel/CSV com um contrato principal por cliente
 * Autenticação: Basic Auth (User = DNS da academia, Password = Secret Key)
 */

import * as XLSX from "xlsx";

const EVO_API_BASE = "https://evo-integracao-api.w12app.com.br";
const EVO_USER = process.env.EVO_USER ?? "";
const EVO_SECRET = process.env.EVO_SECRET ?? "";

export interface AlunoAtivoEVO {
	idFilial: number;
	nomeFilial: string | null;
	nomeCliente: string | null;
	cpf: string | null;
	telefone: string | null;
	email: string | null;
	idCliente: number;
	descricaoContrato: string | null;
	tipoContrato: string | null;
	idTipoContrato: number;
	dataInicio: string | null;
	dataFim: string | null;
}

const CONTRATO_PAGE_SIZE = 25;
const EVO_API_PRO =
	process.env.EVO_API_PRO === "true" || process.env.EVO_API_PRO === "1";
const EVO_LIMITE_REQUESTS_POR_MINUTO = 40;
const EVO_LIMITE_REQUESTS_POR_SEGUNDO = 5;
const EVO_INTERVALO_PLUS_MS =
	Math.ceil(60_000 / EVO_LIMITE_REQUESTS_POR_MINUTO) + 100;
const EVO_INTERVALO_PRO_MS =
	Math.ceil(1000 / EVO_LIMITE_REQUESTS_POR_SEGUNDO) + 50;
const EVO_ESPERA_429_MINUTO_MS = 65_000;
const EVO_ESPERA_429_SEGUNDO_MS = 1_100;
const EVO_MAX_RETRIES_429 = 3;

let ultimoRequestEVOMS = 0;
let filaThrottleEVO: Promise<void> = Promise.resolve();

type ClienteRaw = Record<string, unknown>;

function getAuthHeader(): string {
	const credentials = Buffer.from(`${EVO_USER}:${EVO_SECRET}`).toString(
		"base64",
	);
	return `Basic ${credentials}`;
}

function toNum(val: string | number | undefined): number {
	if (val === undefined || val === null || val === "") return 0;
	return typeof val === "number" ? val : parseInt(String(val), 10) || 0;
}

function toStr(val: string | number | undefined): string | null {
	if (val === undefined || val === null) return null;
	const s = String(val).trim();
	return s === "" ? null : s;
}

function getRawVal(obj: ClienteRaw, ...keys: string[]): string | number | undefined {
	for (const k of keys) {
		const v = obj[k];
		if (v !== undefined && v !== null && v !== "") return v as string | number;
	}
	return undefined;
}

function rawParaAlunoAtivo(raw: ClienteRaw): AlunoAtivoEVO {
	return {
		idFilial: toNum(getRawVal(raw, "idFilial", "IdFilial")),
		nomeFilial: toStr(getRawVal(raw, "filial", "Filial")),
		nomeCliente: toStr(getRawVal(raw, "nomeCompleto", "NomeCompleto")),
		cpf: toStr(getRawVal(raw, "cpf", "Cpf")),
		telefone: toStr(getRawVal(raw, "telefone", "Telefone")),
		email: toStr(getRawVal(raw, "email", "Email")),
		idCliente: toNum(getRawVal(raw, "idCliente", "IdCliente")),
		descricaoContrato: toStr(getRawVal(raw, "contratoAtivo", "ContratoAtivo")),
		tipoContrato: toStr(getRawVal(raw, "tipoContrato", "TipoContrato")),
		idTipoContrato: toNum(getRawVal(raw, "idTipoContrato", "IdTipoContrato")),
		dataInicio: toStr(getRawVal(raw, "dtInicioContratoAtivo", "DtInicioContratoAtivo")),
		dataFim: toStr(getRawVal(raw, "dtFimContratoAtivo", "DtFimContratoAtivo")),
	};
}

function isExcel(buffer: ArrayBuffer): boolean {
	if (buffer.byteLength < 2) return false;
	const arr = new Uint8Array(buffer);
	return arr[0] === 0x50 && arr[1] === 0x4b; // PK = ZIP/XLSX
}

/**
 * Mapeia nomes de coluna do Excel/CSV (EVO pode usar variações) para chaves
 * esperadas. Inclui as colunas em inglês de `/api/v2/members/active-members`.
 */
function normalizarCol(nome: string): string {
	const s = String(nome).trim().toLowerCase().replace(/\s+/g, "");
	const map: Record<string, string> = {
		idfilial: "idFilial",
		idbranch: "idFilial",
		filial: "filial",
		branchname: "filial",
		idcliente: "idCliente",
		idmember: "idCliente",
		nomecompleto: "nomeCompleto",
		nome: "nomeCompleto",
		membername: "nomeCompleto",
		document: "cpf",
		cpf: "cpf",
		telefone: "telefone",
		email: "email",
		contratoativo: "contratoAtivo",
		contrato: "contratoAtivo",
		contractdescription: "contratoAtivo",
		contracttype: "tipoContrato",
		idcontracttype: "idTipoContrato",
		dtiniciocontratoativo: "dtInicioContratoAtivo",
		datainicio: "dtInicioContratoAtivo",
		inicio: "dtInicioContratoAtivo",
		startdate: "dtInicioContratoAtivo",
		dtfimcontratoativo: "dtFimContratoAtivo",
		datafim: "dtFimContratoAtivo",
		fim: "dtFimContratoAtivo",
		enddate: "dtFimContratoAtivo",
	};
	return map[s] ?? nome;
}

/** Verifica se o texto parece CSV (cabeçalho com IdFilial/IdBranch ou IdCliente/IdMember) */
function isCsv(text: string): boolean {
	const firstLine = text.split("\n")[0] ?? "";
	return (
		firstLine.includes("IdFilial") ||
		firstLine.includes("IdCliente") ||
		firstLine.includes("IdBranch") ||
		firstLine.includes("IdMember") ||
		(firstLine.includes(";") && firstLine.toLowerCase().includes("filial"))
	);
}

/** Parse CSV com separador ; (formato EVO) */
function extrairClientesDeCSV(text: string): ClienteRaw[] {
	const lines = text.trim().split(/\r?\n/);
	if (lines.length < 2) return [];

	const sep = lines[0].includes(";") ? ";" : ",";
	const headers = parseCsvLine(lines[0], sep);
	const clientes: ClienteRaw[] = [];

	for (let i = 1; i < lines.length; i++) {
		const values = parseCsvLine(lines[i], sep);
		if (values.length === 0 || !values.some((v) => v.trim())) continue;

		const obj: ClienteRaw = {};
		headers.forEach((h, idx) => {
			const val = values[idx]?.trim();
			if (val) obj[normalizarCol(h)] = val;
		});
		if ("idCliente" in obj || "nomeCompleto" in obj) clientes.push(obj);
	}
	return clientes;
}

function parseCsvLine(line: string, sep: string): string[] {
	const result: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (c === '"') {
			inQuotes = !inQuotes;
		} else if (!inQuotes && c === sep) {
			result.push(current);
			current = "";
		} else {
			current += c;
		}
	}
	result.push(current);
	return result;
}

/** Extrai clientes de planilha Excel retornada pela API */
function extrairClientesDeExcel(buffer: ArrayBuffer): ClienteRaw[] {
	const workbook = XLSX.read(buffer, { type: "array" });
	const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
	if (!firstSheet) return [];

	const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
		raw: false,
		defval: "",
	});
	if (rows.length === 0) return [];

	const clientes: ClienteRaw[] = [];
	for (const row of rows) {
		const obj: ClienteRaw = {};
		for (const [col, val] of Object.entries(row)) {
			if (val === undefined || val === null || String(val).trim() === "") continue;
			const key = normalizarCol(col);
			obj[key] = val;
		}
		const hasCliente = "idCliente" in obj || "nomeCompleto" in obj;
		if (hasCliente && Object.keys(obj).length > 0) clientes.push(obj);
	}
	return clientes;
}

/** Parse data no formato DD/MM/YYYY ou ISO */
function parseDataBR(str: string | null): Date | null {
	if (!str || !str.trim()) return null;
	const s = str.trim();
	const ddmmyy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
	if (ddmmyy) {
		const [, d, m, y] = ddmmyy;
		const date = new Date(parseInt(y!, 10), parseInt(m!, 10) - 1, parseInt(d!, 10));
		return isNaN(date.getTime()) ? null : date;
	}
	const date = new Date(s);
	return isNaN(date.getTime()) ? null : date;
}

function estaAtivoNaData(
	aluno: AlunoAtivoEVO,
	dataReferencia: Date,
): boolean {
	const hoje = new Date(
		dataReferencia.getFullYear(),
		dataReferencia.getMonth(),
		dataReferencia.getDate(),
	);
	const inicio = parseDataBR(aluno.dataInicio);
	const fim = parseDataBR(aluno.dataFim);

	if (!inicio) return false;
	if (!fim) return hoje >= new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate());

	const inicioDate = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate());
	const fimDate = new Date(fim.getFullYear(), fim.getMonth(), fim.getDate());

	return hoje >= inicioDate && hoje <= fimDate;
}

function credenciaisNaoConfiguradas(): string {
	return "Credenciais EVO não configuradas. Defina EVO_USER e EVO_SECRET no .env";
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function obterIntervaloMinimoEVOMS(): number {
	return EVO_API_PRO ? EVO_INTERVALO_PRO_MS : EVO_INTERVALO_PLUS_MS;
}

function esperaApos429(corpoErro: string): number {
	const texto = corpoErro.toLowerCase();
	if (
		texto.includes("5 per 1s") ||
		texto.includes("per 1s") ||
		texto.includes("quota exceeded")
	) {
		return EVO_ESPERA_429_SEGUNDO_MS;
	}
	if (texto.includes("per minute") || texto.includes("40 request")) {
		return EVO_ESPERA_429_MINUTO_MS;
	}
	return EVO_API_PRO ? EVO_ESPERA_429_SEGUNDO_MS : EVO_ESPERA_429_MINUTO_MS;
}

function aguardarSlotEVO(): Promise<void> {
	const intervaloMinimo = obterIntervaloMinimoEVOMS();
	const execucao = filaThrottleEVO.then(async () => {
		const agora = Date.now();
		const intervalo = agora - ultimoRequestEVOMS;
		if (ultimoRequestEVOMS > 0 && intervalo < intervaloMinimo) {
			await sleep(intervaloMinimo - intervalo);
		}
		ultimoRequestEVOMS = Date.now();
	});
	filaThrottleEVO = execucao.catch(() => {});
	return execucao;
}

async function fetchEVOResponse(
	url: string,
	init: RequestInit = {},
	tentativa429 = 0,
): Promise<Response> {
	await aguardarSlotEVO();

	const res = await fetch(url, {
		...init,
		headers: {
			Authorization: getAuthHeader(),
			...init.headers,
		},
	});

	if (res.status === 429 && tentativa429 < EVO_MAX_RETRIES_429) {
		const corpoErro = await res.text();
		await sleep(esperaApos429(corpoErro));
		ultimoRequestEVOMS = 0;
		return fetchEVOResponse(url, init, tentativa429 + 1);
	}

	return res;
}

async function fetchJsonEVO<T>(url: string): Promise<T> {
	const res = await fetchEVOResponse(url, {
		headers: { Accept: "application/json" },
	});

	if (!res.ok) {
		const text = await res.text();
		throw new Error(`EVO API retornou ${res.status}: ${text.slice(0, 200)}`);
	}

	return res.json() as Promise<T>;
}

/**
 * Busca alunos ativos na EVO e filtra os vigentes na data.
 *
 * Usa `/api/v2/members/active-members` (retorna planilha com colunas em inglês).
 * O antigo `/api/v2/management/activeclients` foi mantido na documentação mas
 * responde 406 para qualquer Accept, por isso não é mais usado.
 *
 * @param dataReferencia - Data para checar vigência (padrão: hoje)
 */
export async function getAlunosAtivos(
	dataReferencia: Date = new Date(),
): Promise<{ alunos: AlunoAtivoEVO[]; erro?: string }> {
	if (!EVO_USER || !EVO_SECRET) {
		return {
			alunos: [],
			erro: "Credenciais EVO não configuradas. Defina EVO_USER e EVO_SECRET no .env",
		};
	}

	const url = `${EVO_API_BASE}/api/v2/members/active-members`;

	try {
		const res = await fetchEVOResponse(url, {
			headers: { Accept: "text/csv, application/vnd.ms-excel, */*" },
		});
		const buffer = await res.arrayBuffer();

		if (!res.ok) {
			const text = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
			return {
				alunos: [],
				erro: `EVO API retornou ${res.status}: ${text.slice(0, 200)}`,
			};
		}

		if (res.status === 204 || buffer.byteLength === 0) {
			return { alunos: [] };
		}

		let clientesRaw: ClienteRaw[];
		if (isExcel(buffer)) {
			clientesRaw = extrairClientesDeExcel(buffer);
		} else {
			const text = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
			const trimmed = text.trim();
			if (isCsv(trimmed)) {
				clientesRaw = extrairClientesDeCSV(trimmed);
			} else {
				return {
					alunos: [],
					erro: `EVO API retornou conteúdo inesperado. Esperado Excel ou CSV.`,
				};
			}
		}

		const alunos = clientesRaw
			.map(rawParaAlunoAtivo)
			.filter((a) => estaAtivoNaData(a, dataReferencia));

		return { alunos };
	} catch (err) {
		const msg = err instanceof Error ? err.message : "Erro desconhecido";
		return { alunos: [], erro: `Erro ao buscar alunos na EVO: ${msg}` };
	}
}

const STATUS_CONTRATO_CANCELADO = 2;
/** Trava de segurança na paginação de cancelamentos (25 * 80 = 2000 contratos) */
const MAX_PAGINAS_CANCELAMENTOS = 80;

type ContratoCanceladoRaw = {
	idMemberMemberShip?: number;
	idMember?: number;
	cancelDate?: string | null;
	statusMemberMembership?: number;
};

/**
 * Conta contratos cancelados no mês via `/api/v3/membermembership`
 * (statusMemberMembership=2 + faixa de cancelDate).
 *
 * Substitui `/api/v2/management/not-renewed`, que responde 406 para qualquer
 * Accept desde 2026 — o relatório de não-renovados deixou de ser servido.
 */
export async function getCancelamentosNoMes(
	dataRef: Date = new Date(),
): Promise<{ total: number; erro?: string }> {
	if (!EVO_USER || !EVO_SECRET) {
		return {
			total: 0,
			erro: "Credenciais EVO não configuradas. Defina EVO_USER e EVO_SECRET no .env",
		};
	}

	const ano = dataRef.getFullYear();
	const mes = dataRef.getMonth();
	const inicio = new Date(Date.UTC(ano, mes, 1, 0, 0, 0));
	const fim = new Date(Date.UTC(ano, mes + 1, 0, 23, 59, 59));

	try {
		const contratos = new Set<number>();
		let semIdentificador = 0;
		let skip = 0;

		for (let pagina = 0; pagina < MAX_PAGINAS_CANCELAMENTOS; pagina++) {
			const qs = new URLSearchParams({
				statusMemberMembership: String(STATUS_CONTRATO_CANCELADO),
				cancelDateStart: inicio.toISOString(),
				cancelDateEnd: fim.toISOString(),
				take: String(CONTRATO_PAGE_SIZE),
				skip: String(skip),
			});

			const url = `${EVO_API_BASE}/api/v3/membermembership?${qs.toString()}`;
			const batch = await fetchJsonEVO<ContratoCanceladoRaw[]>(url);

			if (!Array.isArray(batch) || batch.length === 0) break;

			for (const contrato of batch) {
				if (
					contrato.statusMemberMembership !== undefined &&
					contrato.statusMemberMembership !== STATUS_CONTRATO_CANCELADO
				) {
					continue;
				}
				if (contrato.idMemberMemberShip != null) {
					contratos.add(contrato.idMemberMemberShip);
				} else {
					semIdentificador++;
				}
			}

			if (batch.length < CONTRATO_PAGE_SIZE) break;
			skip += CONTRATO_PAGE_SIZE;
		}

		return { total: contratos.size + semIdentificador };
	} catch (err) {
		const msg = err instanceof Error ? err.message : "Erro desconhecido";
		return { total: 0, erro: `Erro ao buscar cancelamentos na EVO: ${msg}` };
	}
}

/** Nota fiscal de saída (NFS-e/NF-e/NFC-e) emitida via integração eNotas. */
export interface NotaFiscalSaidaEVO {
	id: string;
	tipo: string | null;
	numero: string | null;
	status: string | null;
	dataEmissao: string | null;
	enviadaPorEmail: boolean;
	nomeCliente: string | null;
	valorTotal: number;
	linkDownloadPDF: string | null;
}

type NotaFiscalRaw = {
	id: string;
	tipo?: string | null;
	numero?: string | null;
	status?: string | null;
	dataEmissao?: string | null;
	enviadaPorEmail?: boolean;
	cliente?: { nome?: string | null } | null;
	valorTotal?: number | null;
	linkDownloadPDF?: string | null;
};

const INVOICE_PAGE_SIZE = 250;

function rawParaNotaFiscal(raw: NotaFiscalRaw): NotaFiscalSaidaEVO {
	return {
		id: raw.id,
		tipo: raw.tipo ?? null,
		numero: raw.numero ?? null,
		status: raw.status ?? null,
		dataEmissao: raw.dataEmissao ?? null,
		enviadaPorEmail: raw.enviadaPorEmail ?? false,
		nomeCliente: raw.cliente?.nome ?? null,
		valorTotal: raw.valorTotal ?? 0,
		linkDownloadPDF: raw.linkDownloadPDF ?? null,
	};
}

export interface BuscarNotasFiscaisEVOParams {
	issueDateStart: Date;
	issueDateEnd: Date;
	/** Quando informado, retorna só notas cuja última alteração ocorreu a partir desta data (sincronização incremental). */
	lastDateChangeStart?: Date;
}

/**
 * Status "Emitida"/"Autorizada" no filtro `statusInvoice` do endpoint de
 * invoices (1-Emitida, 2-Com erro, 3-Cancelada, 4-Criada). É o único filtro
 * confiável: o campo de texto `status` retornado varia bastante entre
 * integrações ("Autorizada", "CancelamentoNegado", `null`, ...) e não segue
 * um vocabulário fixo, então não deve ser usado para decidir validade.
 */
const INVOICE_STATUS_EMITIDA = "1";

/**
 * Busca notas fiscais de saída (NFS-e/NF-e/NFC-e) emitidas com sucesso
 * (statusInvoice=1) no período informado, via `/api/v2/invoices/get-invoices`
 * (integração eNotas da EVO).
 */
export async function buscarNotasFiscaisSaidaEVO(
	params: BuscarNotasFiscaisEVOParams,
): Promise<{ notas: NotaFiscalSaidaEVO[]; erro?: string }> {
	if (!EVO_USER || !EVO_SECRET) {
		return { notas: [], erro: credenciaisNaoConfiguradas() };
	}

	try {
		const notas: NotaFiscalSaidaEVO[] = [];
		let skip = 0;

		while (true) {
			const qs = new URLSearchParams({
				issueDateStart: params.issueDateStart.toISOString(),
				issueDateEnd: params.issueDateEnd.toISOString(),
				statusInvoice: INVOICE_STATUS_EMITIDA,
				take: String(INVOICE_PAGE_SIZE),
				skip: String(skip),
			});
			if (params.lastDateChangeStart) {
				qs.set(
					"lastDateChangeStart",
					params.lastDateChangeStart.toISOString(),
				);
			}

			const url = `${EVO_API_BASE}/api/v2/invoices/get-invoices?${qs.toString()}`;
			const batch = await fetchJsonEVO<NotaFiscalRaw[]>(url);

			if (!Array.isArray(batch) || batch.length === 0) break;

			notas.push(...batch.map(rawParaNotaFiscal));

			if (batch.length < INVOICE_PAGE_SIZE) break;
			skip += INVOICE_PAGE_SIZE;
		}

		return { notas };
	} catch (err) {
		const msg = err instanceof Error ? err.message : "Erro desconhecido";
		return { notas: [], erro: `Erro ao buscar notas fiscais na EVO: ${msg}` };
	}
}
