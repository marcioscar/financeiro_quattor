/**
 * Máquinas Stone da Quattor e como ler os depósitos da API de conciliação.
 *
 * Os dois StoneCodes são do mesmo CNPJ, então uma chave só (`STONE_KEY`) abre
 * os dois. É a mesma chave da API de conciliação usada no recepcao
 * (`STONE_CONCILIACAO_CHAVE_1`). Fica no `.env` e na stack do Portainer.
 */
export const MAQUINAS_STONE = [
	{ stoneCode: "110355910", apelido: "Maquininhas" },
	{ stoneCode: "345085412", apelido: "Águas (link de pagamento)" },
] as const;

/**
 * A partir deste dia os cartões entram nas receitas pela conciliação (e não
 * mais pela importação do extrato bancário). Antes dele nada é lançado aqui.
 */
export const INICIO_CONCILIACAO = "2026-12-01";

export type TipoCartao = "debito" | "credito";

/**
 * `walletTypeId` de cada depósito (`payments`) → bandeira e tipo. Cada
 * depósito da Stone é exatamente uma linha "RECEBIMENTO STONE <BANDEIRA>
 * <DB|CD><stonecode>" no extrato do banco. Mapa medido em nov/2026: 109 dos
 * 114 depósitos casaram, valor a valor, com a linha do extrato (os 5 restantes
 * eram de 30/11, ainda não importado).
 */
export const CARTEIRAS_STONE: Record<string, { bandeira: string; tipo: TipoCartao }> = {
	"2": { bandeira: "VISA", tipo: "debito" },
	"3": { bandeira: "VISA", tipo: "credito" },
	"5": { bandeira: "MAST", tipo: "debito" },
	"6": { bandeira: "MAST", tipo: "credito" },
	"12": { bandeira: "ELO", tipo: "credito" },
	"15": { bandeira: "AMEX", tipo: "credito" },
};

/** Forma da receita, igual à que a importação do extrato usava. */
export function formaDaReceita(tipo: TipoCartao) {
	return tipo === "debito" ? "Débito" : "Crédito";
}

/** Descrição da receita, no formato da linha do extrato: "STONE VISA CD0110355910". */
export function descricaoDaReceita(bandeira: string | null, tipo: TipoCartao, stoneCode: string) {
	return `STONE ${bandeira ?? "CARTAO"} ${tipo === "debito" ? "DB" : "CD"}0${stoneCode}`;
}

/**
 * Feriados em que a Stone registra o depósito mas o banco (Itaú, agência do
 * DF) só credita no dia útil seguinte. Medido: os depósitos da Stone de
 * 30/11/2026 (Dia do Evangélico, feriado do DF) caíram no extrato em 01/12.
 * Feriado nacional não entra aqui: nele a Stone também não paga. `MM-DD`.
 */
const FERIADOS_BANCO_DF = new Set(["11-30"]);

/**
 * Dia em que o depósito da Stone aparece no extrato do banco: o próprio dia
 * do arquivo, ou o próximo dia útil quando ele cai em fim de semana ou num
 * feriado só do DF. É a data da receita.
 */
export function diaNoBanco(diaStone: string): string {
	let dia = diaStone;
	for (let i = 0; i < 7; i++) {
		const [y, m, d] = dia.split("-").map(Number);
		const semana = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
		if (semana !== 0 && semana !== 6 && !FERIADOS_BANCO_DF.has(dia.slice(5))) return dia;
		dia = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
	}
	return dia;
}

/**
 * Primeiro arquivo da Stone a baixar: 60 dias antes do início. As vendas
 * desses dias trazem a data prevista das parcelas que vencem a partir de
 * 01/12 (crédito à vista cai em D+30), e assim a Conciliação sabe o que era
 * esperado. Também cobre o depósito de fim de semana/feriado que só cai no
 * banco no primeiro dia útil (ex.: Stone 30/11 → banco 01/12).
 */
export const INICIO_DOWNLOAD_STONE = "2026-10-02";
