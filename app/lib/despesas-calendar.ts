/**
 * Datas de despesas vêm de input type="date" (YYYY-MM-DD) e viram meia-noite UTC
 * (`new Date("2026-04-15")`). Intervalos de mês precisam usar o mesmo critério
 * (mês civil em UTC), senão fuso do servidor/cliente desloca abril ↔ março, etc.
 */
export function limitesMesCivilUTC(ano: number, mes: number) {
	const m0 = mes - 1;
	const inicio = new Date(Date.UTC(ano, m0, 1, 0, 0, 0, 0));
	const fim = new Date(Date.UTC(ano, m0 + 1, 0, 23, 59, 59, 999));
	return { inicio, fim };
}

/** `mes` 1–12; compara com a data civil UTC gravada no banco. */
export function despesaCaiNoMesCivil(
	data: Date | string | null | undefined,
	ano: number,
	mes: number,
): boolean {
	if (data == null) return false;
	const dt = new Date(data);
	return (
		dt.getUTCFullYear() === ano && dt.getUTCMonth() + 1 === mes
	);
}

/** Hoje em Brasília como meia-noite UTC (mesmo critério das datas gravadas). */
export function hojeDataCivilUTC(): Date {
	const hoje = new Date().toLocaleDateString("en-CA", {
		timeZone: "America/Sao_Paulo",
	}); // YYYY-MM-DD
	const [y, m, d] = hoje.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d));
}

/**
 * Dias de vencimento a destacar na home, como datas civis `YYYY-MM-DD`
 * (inclusivas). Em dia útil (ter–sex) é só hoje. No sábado, domingo e na
 * segunda é sáb → seg: título que vence no fim de semana pode ser pago na
 * segunda sem juros, então os três dias se pagam juntos.
 */
export function janelaVencimentos(): { de: string; ate: string } {
	const hoje = hojeDataCivilUTC();
	const diaSemana = hoje.getUTCDay(); // 0 = dom, 1 = seg, 6 = sáb
	const deslocar = (dias: number) => {
		const d = new Date(hoje);
		d.setUTCDate(d.getUTCDate() + dias);
		return d.toISOString().slice(0, 10);
	};
	if (diaSemana === 6) return { de: deslocar(0), ate: deslocar(2) };
	if (diaSemana === 0) return { de: deslocar(-1), ate: deslocar(1) };
	if (diaSemana === 1) return { de: deslocar(-2), ate: deslocar(0) };
	return { de: deslocar(0), ate: deslocar(0) };
}

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** `2026-12-05` → `sáb 05/12` (data civil, sem fuso). */
export function formatarDiaVencimento(iso: string) {
	const [y, m, d] = iso.split("-").map(Number);
	const dia = DIAS_SEMANA[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
	return `${dia} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

/** Hora atual em Brasília (0–23). */
export function horaBrasil(): number {
	return Number(
		new Date().toLocaleString("en-US", {
			timeZone: "America/Sao_Paulo",
			hour: "2-digit",
			hourCycle: "h23",
		}),
	);
}

/** `YYYY-MM-DD` + `dias` → `YYYY-MM-DD` (data civil, sem fuso). */
export function somarDiasISO(iso: string, dias: number): string {
	const [y, m, d] = iso.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` → meia-noite UTC (mesma convenção das datas gravadas). */
export function dataDoDiaISO(iso: string): Date {
	return new Date(`${iso}T00:00:00.000Z`);
}
