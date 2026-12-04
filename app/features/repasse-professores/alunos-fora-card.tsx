import { Plus, UserX } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { LABEL_MOTIVO_FORA, type MotivoFora } from "./alunos-fora";
import { calcularRepasseCentavos, formatarCentavos } from "./plano-preco-mensal";
import type { ClienteForaRow } from "./buscar-clientes-plano.server";

/** Ordem de leitura: primeiro o que mais provavelmente merece repasse. */
const ORDEM_MOTIVO: MotivoFora[] = [
  "trancado",
  "cancelado",
  "encerrado-antes",
  "venceu-nao-renovou",
  "pagamento-pendente",
  "em-fila",
  "outro",
];

const VARIANTE_MOTIVO: Record<MotivoFora, "default" | "secondary" | "destructive" | "outline"> = {
  trancado: "default",
  "encerrado-antes": "secondary",
  cancelado: "destructive",
  "venceu-nao-renovou": "secondary",
  "pagamento-pendente": "outline",
  "em-fila": "outline",
  outro: "outline",
};

function formatarData(iso: string | null): string {
  if (!iso) return "—";
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

interface AlunosForaCardProps {
  clientesFora: ClienteForaRow[];
  mesLabel: string;
  /** Alunos que já estão na tabela de cima — incluídos à mão somem daqui. */
  alunoIdsNaLista: Set<string>;
  onIncluir: (cliente: ClienteForaRow) => void;
}

export function AlunosForaCard({ clientesFora, mesLabel, alunoIdsNaLista, onIncluir }: AlunosForaCardProps) {
  const visiveis = clientesFora
    .filter((c) => !c.alunoId || !alunoIdsNaLista.has(c.alunoId))
    .sort(
      (a, b) =>
        ORDEM_MOTIVO.indexOf(a.motivo) - ORDEM_MOTIVO.indexOf(b.motivo) ||
        a.nomeCliente.localeCompare(b.nomeCliente, "pt-BR"),
    );

  const contagem = new Map<MotivoFora, number>();
  for (const c of visiveis) contagem.set(c.motivo, (contagem.get(c.motivo) ?? 0) + 1);

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-lg">
          <UserX className="size-5 shrink-0 text-muted-foreground" />
          Fora do repasse de {mesLabel} ({visiveis.length})
        </CardTitle>
        <CardDescription>
          Alunos da modalidade com plano neste mês ou no anterior que não entraram na lista acima. Não somam no
          total — use "Incluir" se o professor tiver direito ao repasse (entra com o valor cheio), e grave de novo.
          Trancamento de parte do mês não aparece aqui: reduz o repasse na própria linha, na proporção dos dias.
        </CardDescription>
        {contagem.size > 0 && (
          <div className="flex flex-wrap gap-2 pt-2">
            {ORDEM_MOTIVO.filter((m) => contagem.has(m)).map((m) => (
              <Badge key={m} variant={VARIANTE_MOTIVO[m]}>
                {LABEL_MOTIVO_FORA[m]}: {contagem.get(m)}
              </Badge>
            ))}
          </div>
        )}
      </CardHeader>
      <CardContent>
        {visiveis.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum aluno ficou de fora neste mês.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Plano</TableHead>
                  <TableHead>Professor</TableHead>
                  <TableHead>Início</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Motivo</TableHead>
                  <TableHead>50%</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visiveis.map((c) => {
                  const repasse = calcularRepasseCentavos(c.valorCentavos, c.nomePlano);
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.nomeCliente}</TableCell>
                      <TableCell>{c.nomePlano}</TableCell>
                      <TableCell>{c.nomeProfessor ?? "—"}</TableCell>
                      <TableCell>{formatarData(c.dataInicio)}</TableCell>
                      <TableCell>{formatarData(c.dataFim)}</TableCell>
                      <TableCell>
                        <Badge variant={VARIANTE_MOTIVO[c.motivo]}>
                          {c.motivo === "outro" ? c.statusPlano : LABEL_MOTIVO_FORA[c.motivo]}
                        </Badge>
                        {c.motivo === "trancado" && c.diasTrancados != null && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            {c.diasTrancados} de {c.diasNoMes} dias
                          </span>
                        )}
                        {c.dataCancelamento && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            em {formatarData(c.dataCancelamento)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {repasse == null ? "—" : formatarCentavos(repasse)}
                      </TableCell>
                      <TableCell>
                        <Button type="button" variant="outline" size="sm" onClick={() => onIncluir(c)}>
                          <Plus className="mr-1 size-3.5" />
                          Incluir
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
