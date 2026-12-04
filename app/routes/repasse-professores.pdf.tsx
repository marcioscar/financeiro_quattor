import type { Route } from "./+types/repasse-professores.pdf";
import { carregarRepasse } from "~/features/repasse-professores/repasse-contratos.server";
import { getFiltroPlanoPorId, permiteFiltroProfessor } from "~/features/repasse-professores/plano-filtros";
import { gerarRepassePdf, montarNomeArquivoRepassePdf } from "~/features/repasse-professores/repasse-pdf.server";

function parseMesAno(url: URL): { mes: number; ano: number } {
  const hoje = new Date();
  const mesParam = Number.parseInt(url.searchParams.get("mes") ?? "", 10);
  const anoParam = Number.parseInt(url.searchParams.get("ano") ?? "", 10);
  return {
    mes: Number.isFinite(mesParam) && mesParam >= 1 && mesParam <= 12 ? mesParam : hoje.getMonth() + 1,
    ano: Number.isFinite(anoParam) && anoParam >= 2000 && anoParam <= 2100 ? anoParam : hoje.getFullYear(),
  };
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const planoParam = url.searchParams.get("plano");
  const professorParam = url.searchParams.get("professor") ?? "todos";

  const filtro = getFiltroPlanoPorId(planoParam);
  if (!filtro) {
    return new Response("Plano inválido.", { status: 400 });
  }

  const dividirPorProfessor = permiteFiltroProfessor(filtro.id);
  const professorEfetivo = dividirPorProfessor ? professorParam : "todos";
  const { mes, ano } = parseMesAno(url);

  // Mesma fonte da tela — o PDF montava a lista por conta própria e saía com
  // os alunos de um professor só quando o mês estava fechado pela metade.
  const { clientes } = await carregarRepasse(filtro.id, professorEfetivo, { mes, ano });

  if (clientes.length === 0) {
    return new Response("Nenhum aluno encontrado para gerar o PDF.", { status: 404 });
  }

  const pdf = await gerarRepassePdf(mes, ano, filtro.label, professorEfetivo, clientes, dividirPorProfessor);
  const filename = montarNomeArquivoRepassePdf(filtro.label, professorEfetivo, mes, ano);

  return new Response(pdf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Content-Length": String(pdf.length),
    },
  });
}
