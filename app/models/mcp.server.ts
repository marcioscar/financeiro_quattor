import { timingSafeEqual } from "node:crypto";
import { hojeDataCivilUTC, somarDiasISO } from "~/lib/despesas-calendar";
import { INICIO_CONCILIACAO } from "~/lib/stone";
import { getConferenciaCartao, getDiasCartao } from "~/models/conciliacao.server";
import { getContasAPagar } from "~/models/despesas.server";
import { montarFluxoCaixa, movimentoRealizado } from "~/models/fluxo-caixa.server";
import { getSaldos } from "~/models/saldos.server";
import { sincronizarStone, statusStone } from "~/models/stone.server";

/**
 * Conector (servidor MCP) do financeiro da Quattor, SÓ DE LEITURA, para o
 * Claude (Duet, claude.ai) acompanhar as contas: pendências da conciliação dos
 * cartões, contas a pagar e fluxo de caixa. Nenhuma ferramenta lança, dá baixa
 * ou paga. (A única gravação é a mesma da tela Conciliação: baixar da Stone os
 * arquivos diários que faltam, quando são poucos.)
 *
 * Acesso: `POST /mcp/<FINANCEIRO_MCP_CHAVE>` (o conector do Claude só guarda a
 * URL) ou `POST /mcp` com `Authorization: Bearer <chave>`. Sem a variável no
 * servidor, o conector fica desligado. Protocolo MCP "streamable HTTP" sem
 * sessão: cada POST é uma mensagem JSON-RPC e a resposta vem em JSON.
 */

const VERSOES_PROTOCOLO = ["2025-06-18", "2025-03-26", "2024-11-05"];
/** Arquivos da Stone baixados por consulta, como no carregamento da tela. */
const AUTO_SINCRONIZAR_ATE = 9;

export function mcpLigado() {
	return Boolean(process.env.FINANCEIRO_MCP_CHAVE?.trim());
}

export function chaveMcpValida(recebida: string | null | undefined) {
	const esperada = process.env.FINANCEIRO_MCP_CHAVE?.trim();
	if (!esperada || !recebida) return false;
	const a = Buffer.from(esperada);
	const b = Buffer.from(recebida);
	return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Ferramentas
// ---------------------------------------------------------------------------

const r2 = (v: number) => Math.round(v * 100) / 100;
const soma = <T>(lista: T[], valor: (x: T) => number) => r2(lista.reduce((s, x) => s + valor(x), 0));
const inteiroEntre = (v: unknown, min: number, max: number, padrao: number) => {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && n >= min && n <= max ? n : padrao;
};
const hojeISO = () => hojeDataCivilUTC().toISOString().slice(0, 10);

type Ferramenta = {
	name: string;
	title: string;
	description: string;
	inputSchema: Record<string, unknown>;
	executar: (args: Record<string, unknown>, base: string) => Promise<unknown>;
};

/** Como a tela: baixa os arquivos da Stone que faltam, quando são poucos. */
async function stoneEmDia() {
	let status = await statusStone();
	const pendentes = status.maquinas.reduce((s, m) => s + m.pendentes, 0);
	let erros: string[] = [];
	if (pendentes > 0 && pendentes <= AUTO_SINCRONIZAR_ATE) {
		erros = (await sincronizarStone(AUTO_SINCRONIZAR_ATE)).erros;
		status = await statusStone();
	}
	return { status, erros };
}

async function pendenciasConciliacao(args: Record<string, unknown>, base: string) {
	const dias = inteiroEntre(args.dias, 1, 60, 15);
	const hoje = hojeISO();
	const desde = somarDiasISO(hoje, -(dias - 1));
	const de = desde < INICIO_CONCILIACAO ? INICIO_CONCILIACAO : desde;

	const { status, erros } = await stoneEmDia();
	const [cartoes, conferencia] = await Promise.all([
		getDiasCartao(de, hoje),
		getConferenciaCartao(de, new Map(status.maquinas.map((m) => [m.stoneCode, m.ultimoDia]))),
	]);

	const aLancar = cartoes.filter((d) => d.status === "pendente" || d.status === "parcial");
	const depositosALancar = aLancar.flatMap((d) => d.depositos.filter((x) => !x.lancada).map((x) => ({ dia: d.dia, ...x })));
	const venda = (v: (typeof conferencia.vendas.soStone)[number]) => ({
		dia: v.dia,
		hora: v.hora,
		tipo: v.tipo,
		parcelas: v.parcelas,
		valor: v.valor,
		codigoStone: v.codigo,
		alunos: v.alunos.length ? v.alunos : undefined,
		maquina: v.apelido ?? undefined,
	});
	const { vendas, naoPagas } = conferencia;

	return {
		periodo: { de, ate: hoje },
		tela: `${base}/conciliacao?dias=${[7, 15, 30, 60].find((d) => d >= dias) ?? 60}`,
		stone: {
			temChave: status.temChave,
			maquinas: status.maquinas.map((m) => ({ maquina: m.apelido, ultimoArquivo: m.ultimoDia, arquivosPendentes: m.pendentes })),
			errosAoBaixar: erros,
		},
		aLancar: {
			observacao: "Depósitos da Stone já no banco que ainda não viraram receita (o usuário confirma o dia na tela).",
			dias: aLancar.map((d) => d.dia),
			quantidade: depositosALancar.length,
			total: soma(depositosALancar, (x) => x.valor),
		},
		previstoNaoPago: {
			observacao: "Parcelas que a Stone previu pagar até o último arquivo baixado e não pagou.",
			quantidade: naoPagas.length,
			total: soma(naoPagas, (p) => p.liquido),
			itens: naoPagas.map((p) => ({
				maquina: p.apelido,
				cairiaEm: p.diaBanco,
				vendaEm: p.vendaEm,
				tipo: p.tipo,
				parcela: p.parcelas ? `${p.parcela}/${p.parcelas}` : String(p.parcela),
				liquido: p.liquido,
			})),
		},
		vendasRecepcaoXMaquininha: {
			batem: vendas.batem + vendas.outroDia.length + vendas.codigoDiferente.length,
			soNaRecepcao: vendas.soRecepcao.map(venda),
			soNaMaquininha: vendas.soStone.map(venda),
			valorDiferente: vendas.valorDiferente.map((p) => ({ recepcao: venda(p.recepcao), maquininha: venda(p.stone) })),
			codigoDiferenteNaRecepcao: vendas.codigoDiferente.length,
			justificadas: vendas.justificadas.map((j) => ({
				lado: j.lado === "stone" ? "só na maquininha" : "só na recepção",
				justificativa: j.justificativa,
				...venda(j.venda),
			})),
		},
	};
}

async function contasAPagar(args: Record<string, unknown>, base: string) {
	const dias = inteiroEntre(args.dias, 0, 90, 7);
	const hoje = hojeISO();
	const ate = somarDiasISO(hoje, dias);
	const abertas = await getContasAPagar();
	const lista = abertas
		.map((d) => ({
			vencimento: d.data ? d.data.toISOString().slice(0, 10) : null,
			conta: d.conta,
			descricao: d.descricao,
			tipo: d.tipo,
			valor: r2(Number(d.valor || 0)),
			temBoleto: Boolean(d.boleto_path),
		}))
		.filter((d) => !d.vencimento || d.vencimento <= ate)
		.sort((a, b) => (a.vencimento ?? "").localeCompare(b.vencimento ?? ""));
	const vencidas = lista.filter((d) => d.vencimento && d.vencimento < hoje);
	const aVencer = lista.filter((d) => !d.vencimento || d.vencimento >= hoje);
	return {
		hoje,
		ate,
		tela: `${base}/contas`,
		observacao: "Despesas não pagas do ano corrente, como na tela Contas a pagar.",
		vencidas: { quantidade: vencidas.length, total: soma(vencidas, (d) => d.valor), itens: vencidas },
		aVencer: { quantidade: aVencer.length, total: soma(aVencer, (d) => d.valor), itens: aVencer },
	};
}

async function fluxoDeCaixa(args: Record<string, unknown>, base: string) {
	const dias = inteiroEntre(args.dias, 1, 90, 30);
	const hoje = hojeISO();
	const [fluxo, saldos] = await Promise.all([montarFluxoCaixa(hoje, somarDiasISO(hoje, dias - 1)), getSaldos()]);

	// Saldo informado + o que entrou e saiu desde então = saldo de hoje (mesma conta da tela).
	const dataSaldo = saldos.map((s) => s.data).sort()[0];
	let saldoHoje: number | null = null;
	if (dataSaldo) {
		const realizado = await movimentoRealizado(dataSaldo, hoje);
		saldoHoje = r2(saldos.reduce((s, x) => s + x.valor, 0) + realizado.recebido - realizado.pago);
	}

	const porDia = new Map<string, { entradas: number; saidas: number }>();
	for (const i of fluxo.itens) {
		const d = porDia.get(i.data) ?? { entradas: 0, saidas: 0 };
		if (i.tipo === "entrada") d.entradas += i.valor;
		else d.saidas += i.valor;
		porDia.set(i.data, d);
	}
	let acumulado = saldoHoje ?? 0;
	let menor: { dia: string; saldo: number } | null = null;
	const listaDias = [...porDia.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([dia, d]) => {
			acumulado += d.entradas - d.saidas;
			if (!menor || acumulado < menor.saldo) menor = { dia, saldo: r2(acumulado) };
			return { dia, entradas: r2(d.entradas), saidas: r2(d.saidas), acumulado: r2(acumulado) };
		});
	const entradas = fluxo.itens.filter((i) => i.tipo === "entrada");
	const saidas = fluxo.itens.filter((i) => i.tipo === "saida");
	const porOrigem = (lista: typeof fluxo.itens) =>
		Object.fromEntries(
			[...new Set(lista.map((i) => i.origem))].map((o) => [o, soma(lista.filter((i) => i.origem === o), (i) => i.valor)]),
		);
	return {
		hoje: fluxo.hoje,
		ate: fluxo.ate,
		tela: `${base}/fluxo_caixa?dias=${[7, 15, 30, 60, 90].find((d) => d >= dias) ?? 30}`,
		saldoHoje,
		saldosInformados: saldos,
		observacao:
			saldoHoje == null
				? "Sem saldo de partida (nenhum saldo digitado na tela): o acumulado é só o resultado do período."
				: "saldoHoje = saldos digitados na tela + receitas lançadas − despesas pagas desde então. Entradas de cartão = parcelas do recepcao × relação líquido/bruto medida nos depósitos da Stone.",
		fatorLiquidoCartao: fluxo.fatorCartao,
		totais: {
			entradas: soma(entradas, (i) => i.valor),
			saidas: soma(saidas, (i) => i.valor),
			resultado: r2(soma(entradas, (i) => i.valor) - soma(saidas, (i) => i.valor)),
			entradasPorOrigem: porOrigem(entradas),
			saidasPorOrigem: porOrigem(saidas),
		},
		menorSaldoNoPeriodo: menor,
		porDia: listaDias,
		saidasAtrasadas: { quantidade: fluxo.atrasados.length, total: soma(fluxo.atrasados, (i) => i.valor), itens: fluxo.atrasados },
	};
}

const FERRAMENTAS: Ferramenta[] = [
	{
		name: "pendencias_conciliacao",
		title: "Pendências da conciliação dos cartões",
		description:
			"Confere os cartões (tela Conciliação): depósitos da Stone já no banco e ainda não lançados como receita, parcelas que a Stone previu pagar e não pagou, e as vendas de cartão da recepção que não batem com as maquininhas (só na recepção, só na maquininha, valor diferente), além das já justificadas. Também diz até que dia os arquivos da Stone foram baixados. Só lê.",
		inputSchema: {
			type: "object",
			properties: { dias: { type: "integer", minimum: 1, maximum: 60, description: "Quantos dias para trás, contando hoje (padrão 15). Nada antes de 01/12/2026." } },
			additionalProperties: false,
		},
		executar: pendenciasConciliacao,
	},
	{
		name: "contas_a_pagar",
		title: "Contas a pagar",
		description: "Despesas em aberto (não pagas): as vencidas e as que vencem de hoje até daqui a N dias, com conta, descrição e valor. Só lê.",
		inputSchema: {
			type: "object",
			properties: { dias: { type: "integer", minimum: 0, maximum: 90, description: "Vencendo até quantos dias à frente (padrão 7; 0 = só hoje)." } },
			additionalProperties: false,
		},
		executar: contasAPagar,
	},
	{
		name: "fluxo_de_caixa",
		title: "Fluxo de caixa",
		description:
			"Previsão de entradas (parcelas de cartão e cheques do recepcao) e saídas (contas a pagar, folha) de hoje até N dias, por dia, com o saldo de hoje, o acumulado, o menor saldo do período e as saídas atrasadas. Só lê.",
		inputSchema: {
			type: "object",
			properties: { dias: { type: "integer", minimum: 1, maximum: 90, description: "Quantos dias à frente, contando hoje (padrão 30)." } },
			additionalProperties: false,
		},
		executar: fluxoDeCaixa,
	},
];

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

type Mensagem = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const erroRpc = (id: Mensagem["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function responder(m: Mensagem, base: string) {
	const id = m.id;
	switch (m.method) {
		case "initialize": {
			const pedida = String(m.params?.protocolVersion ?? "");
			return {
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: VERSOES_PROTOCOLO.includes(pedida) ? pedida : VERSOES_PROTOCOLO[0],
					capabilities: { tools: { listChanged: false } },
					serverInfo: { name: "quattor-financeiro", title: "Financeiro Quattor", version: "1.0.0" },
					instructions:
						"Financeiro da Quattor Academia. Tudo aqui é só leitura: para lançar, confirmar, dar baixa ou justificar algo, o usuário usa as telas (cada resposta traz o link em `tela`). Valores em reais; datas YYYY-MM-DD no horário de Brasília. Responda em português.",
				},
			};
		}
		case "ping":
			return { jsonrpc: "2.0", id, result: {} };
		case "tools/list":
			return {
				jsonrpc: "2.0",
				id,
				result: {
					tools: FERRAMENTAS.map(({ executar: _, ...f }) => ({
						...f,
						annotations: { title: f.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
					})),
				},
			};
		case "tools/call": {
			const nome = String(m.params?.name ?? "");
			const f = FERRAMENTAS.find((x) => x.name === nome);
			if (!f) return erroRpc(id, -32602, `Ferramenta desconhecida: ${nome}`);
			const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
			try {
				const resultado = await f.executar(args, base);
				return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(resultado) }], isError: false } };
			} catch (e) {
				const msg = e instanceof Error ? e.message : String(e);
				return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Erro ao consultar o financeiro: ${msg}` }], isError: true } };
			}
		}
		default:
			return erroRpc(id, -32601, `Método não suportado: ${m.method}`);
	}
}

/** Uma requisição POST do protocolo: mensagem única ou lote. */
export async function atenderMcp(corpo: unknown, base: string): Promise<Response> {
	const lote = Array.isArray(corpo);
	const mensagens = (lote ? corpo : [corpo]) as Mensagem[];
	if (!mensagens.length || mensagens.some((m) => !m || typeof m !== "object")) {
		return Response.json(erroRpc(null, -32600, "Requisição inválida"), { status: 400 });
	}
	// Notificações e respostas (sem método com id) não têm resposta.
	const pedidos = mensagens.filter((m) => m.method && m.id !== undefined && m.id !== null);
	if (!pedidos.length) return new Response(null, { status: 202 });
	const respostas = await Promise.all(pedidos.map((m) => responder(m, base)));
	return Response.json(lote ? respostas : respostas[0]);
}
