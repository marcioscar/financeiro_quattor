import { db } from "~/db.server";
import { whereVigenteEm } from "~/features/repasse-professores/vigencia-plano";

/**
 * Alunos com plano vigente hoje, contados no banco do recepcao (mesmo Mongo),
 * igual ao "Alunos ativos" do Gerencial de lá (`alunosAtivos` em
 * financeiro-dashboard/dashboard.server.ts). Conta pessoas distintas, não
 * planos: quem faz musculação e pilates é um aluno só.
 */
export async function contarAlunosAtivos(): Promise<{ total: number; erro?: string }> {
	try {
		const planos = await db.planoContratado.findMany({
			where: whereVigenteEm(new Date()),
			select: { alunoId: true },
		});
		return { total: new Set(planos.map((p) => p.alunoId)).size };
	} catch (e) {
		return { total: 0, erro: e instanceof Error ? e.message : String(e) };
	}
}
