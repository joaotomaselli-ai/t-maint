import React, { forwardRef } from 'react';
import { format } from "date-fns";
import type { Client, ServiceReport, Settings, ServiceSession, Technician } from "@/lib/api";
import { reportTotals, fmtCurrency, fmtHours, reportTotalsWithSessions, diffHours } from "@/lib/api";

type OSReportPrintProps = {
  report: ServiceReport;
  client?: Client;
  settings: Settings;
  sessions?: ServiceSession[];
  technicians?: Pick<Technician, "id" | "name">[];
  includeValues?: boolean;
  photos?: { kind: string; url: string }[];
  technicianName?: string;
  showLunchDeductionDetail?: boolean;
};

export const OSReportPrint = forwardRef<HTMLDivElement, OSReportPrintProps>(({
  report, client, settings, sessions = [], technicians = [], includeValues = false, photos = [], technicianName, showLunchDeductionDetail = true
}, ref) => {
  const isPreventive = report.type === "preventiva";
  const t = reportTotalsWithSessions(report, sessions, client);
  // Só o primeiro dia: cada linha da tabela mostra as próprias horas; a soma da OS fica na linha de total.
  const firstDay = reportTotals(report, client);
  const techByName = new Map(technicians.map(tt => [tt.id, tt.name]));
  const totalLunchDeducted = (report.deductLunchFromClient ? (report.lunchHours || 0) : 0) + sessions.reduce((acc, s) => acc + (s.deductLunchFromClient ? (s.lunchHours || 0) : 0), 0);
  const totalLunchHours = (report.lunchHours || 0) + sessions.reduce((acc, s) => acc + (s.lunchHours || 0), 0);
  const totalDowntime = (report.downtimeHours || 0) + sessions.reduce((acc, s) => acc + (s.downtimeHours || 0), 0);
  
  const beforePhotos = photos.filter(p => p.kind.includes('before'));
  const afterPhotos = photos.filter(p => p.kind.includes('after'));
  const reqPhotos = photos.filter(p => p.kind.includes('future') || p.kind.includes('replacement'));
  const otherPhotos = photos.filter(p => !p.kind.includes('before') && !p.kind.includes('after') && !p.kind.includes('future') && !p.kind.includes('replacement'));
  const hasPhotos = photos.length > 0;

  const renderPhotoTable = (photosList: {url: string}[], altText: string) => {
    const rows = [];
    for (let i = 0; i < photosList.length; i += 2) {
      rows.push(photosList.slice(i, i + 2));
    }
    return (
      <table className="w-full" style={{ tableLayout: 'fixed' }}>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}>
              {row.map((p, i) => (
                <td key={i} className={`w-1/2 align-top pb-6 ${i === 0 ? 'pr-3' : 'pl-3'}`}>
                  <div className="rounded-lg overflow-hidden border border-slate-200 shadow-sm">
                    <div className="aspect-[4/3] w-full bg-slate-100 flex items-center justify-center p-1">
                      <img src={p.url} alt={altText} className="max-w-full max-h-full object-contain rounded" />
                    </div>
                  </div>
                </td>
              ))}
              {row.length === 1 && <td className="w-1/2"></td>}
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  return (
    <div ref={ref} className="bg-white text-slate-800 p-8 font-sans w-full max-w-[210mm] mx-auto" style={{ fontFamily: "'Inter', 'Helvetica', sans-serif" }}>
      {/* HEADER */}
      <header className="flex justify-between items-start border-b-[3px] border-[#003B73] pb-6 mb-8">
        <div className="flex items-center gap-6">
          {settings.logoUrl && (
            <img src={settings.logoUrl} alt="Logo" className="max-h-16 w-auto object-contain" />
          )}
          <div>
            <h1 className="text-2xl font-black text-[#002b5e] m-0">{settings.companyName || "Relatório de Serviço"}</h1>
            <p className="text-sm text-slate-500 mt-1">
              {[settings.cnpj && `CNPJ ${settings.cnpj}`, settings.phone, settings.address].filter(Boolean).join(" • ")}
            </p>
          </div>
        </div>
        <div className="text-right">
          <div className="bg-[#003B73] text-white px-4 py-2 rounded-md font-bold text-lg inline-block mb-2">
            OS Nº {report.orderNumber || report.id.substring(0, 8)}
          </div>
          <p className="text-sm text-slate-500">Emitido em {format(new Date(), "dd/MM/yyyy HH:mm")}</p>
          <p className="text-sm font-semibold text-slate-700 mt-1 uppercase tracking-wider">{isPreventive ? "Preventiva" : "Corretiva"}</p>
        </div>
      </header>

      {/* METADADOS (Grid) */}
      <section className="grid grid-cols-2 gap-x-8 gap-y-4 mb-6">
        <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
          <p className="text-xs text-slate-500 uppercase tracking-wide font-semibold mb-1">Cliente</p>
          <p className="font-bold text-slate-800 text-lg">{client?.name || "—"}</p>
        </div>
        <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
          <p className="text-xs text-slate-500 uppercase tracking-wide font-semibold mb-1">Data do Serviço</p>
          <p className="font-bold text-slate-800 text-lg">{format(new Date(report.date + "T00:00:00"), "dd/MM/yyyy")}</p>
        </div>
        <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
          <p className="text-xs text-slate-500 uppercase tracking-wide font-semibold mb-1">Equipamento / Máquina</p>
          <p className="font-medium text-slate-800">{report.machine || "—"}</p>
        </div>
        <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
          <p className="text-xs text-slate-500 uppercase tracking-wide font-semibold mb-1">Técnico Responsável / Solicitante</p>
          <p className="font-medium text-slate-800">{report.technician || settings.technicianName || "—"} / {report.requester || "—"}</p>
        </div>
      </section>

      {totalDowntime > 0 && (
        <section className="mb-6 bg-amber-50/80 border border-amber-200/90 rounded-lg p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-amber-800 uppercase tracking-wider font-bold">Tempo de Parada de Máquina (Downtime)</p>
            <p className="text-xs text-amber-900 mt-0.5 font-medium">Equipamento indisponível / sem produzir durante o atendimento</p>
          </div>
          <div className="text-right">
            <span className="text-xl font-extrabold text-amber-900 font-mono">{fmtHours(totalDowntime)}</span>
          </div>
        </section>
      )}

      {/* CONTEÚDO TÉCNICO */}
      <section className="mb-8 space-y-6">
        <div>
          <h3 className="text-sm font-bold text-[#003B73] uppercase tracking-wider mb-2 border-b border-slate-200 pb-1">
            {isPreventive ? "Atividades Mecânicas" : "Descrição do Serviço Solicitado"}
          </h3>
          <p className="text-slate-700 text-justify leading-relaxed whitespace-pre-wrap">{report.description || "Nenhuma descrição fornecida."}</p>
        </div>
        
        <div>
          <h3 className="text-sm font-bold text-[#003B73] uppercase tracking-wider mb-2 border-b border-slate-200 pb-1">
            {isPreventive ? "Atividades Elétricas" : "Resumo dos Serviços Executados"}
          </h3>
          <p className="text-slate-700 text-justify leading-relaxed whitespace-pre-wrap">{report.summary || "Nenhum resumo fornecido."}</p>
        </div>

        {report.futureReplacements && (
          <div>
            <h3 className="text-sm font-bold text-amber-600 uppercase tracking-wider mb-2 border-b border-amber-200 pb-1">
              Requisições para Troca Futura
            </h3>
            <p className="text-slate-700 text-justify leading-relaxed whitespace-pre-wrap">{report.futureReplacements}</p>
          </div>
        )}

        {report.observation && (
          <div>
            <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-2 border-b border-slate-200 pb-1">Observações Gerais</h3>
            <p className="text-slate-700 text-justify leading-relaxed whitespace-pre-wrap">{report.observation}</p>
          </div>
        )}

        {/* ATIVIDADES DAS SESSÕES ADICIONAIS */}
        {sessions.some(s => s.activitiesDone?.trim() || s.observation?.trim()) && (
          <div className="space-y-4 pt-2">
            <h3 className="text-sm font-bold text-[#003B73] uppercase tracking-wider border-b border-slate-200 pb-1">
              Atividades Executadas e Observações das Sessões Adicionais
            </h3>
            {sessions.map((s, i) => {
              if (!s.activitiesDone?.trim() && !s.observation?.trim()) return null;
              const techName = (s.technicianId && techByName.get(s.technicianId)) || report.technician || "Técnico";
              const formattedDate = format(new Date(s.date + "T00:00:00"), "dd/MM/yyyy");
              return (
                <div key={i} className="bg-slate-50 p-4 rounded-lg border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-800 border-b border-slate-200/60 pb-1.5">
                    <span>Sessão / Dia Adicional ({formattedDate}) — {techName}</span>
                  </div>
                  {s.activitiesDone?.trim() && (
                    <div>
                      <p className="text-[11px] font-bold text-[#003B73] uppercase tracking-wider mb-0.5">Descrição das Atividades Executadas:</p>
                      <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">{s.activitiesDone}</p>
                    </div>
                  )}
                  {s.observation?.trim() && (
                    <div className="pt-1">
                      <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-0.5">Observações:</p>
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{s.observation}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SESSÕES E HORÁRIOS (Tabelas Elegantes) */}
      <section className="mb-8" style={{ pageBreakInside: 'avoid' }}>
        <h3 className="text-sm font-bold text-[#003B73] uppercase tracking-wider mb-4 border-b border-slate-200 pb-1">Apontamentos de Horas</h3>
        
        <table className="w-full text-sm text-left">
          <thead className="text-xs text-slate-500 uppercase bg-slate-50 border-y border-slate-200">
            <tr>
              <th className="px-4 py-3 font-semibold">Técnico</th>
              <th className="px-4 py-3 font-semibold">Data</th>
              <th className="px-4 py-3 font-semibold text-center">Deslocamento (Ida)</th>
              <th className="px-4 py-3 font-semibold text-center">Serviço</th>
              <th className="px-4 py-3 font-semibold text-center">Deslocamento (Volta)</th>
              <th className="px-4 py-3 font-semibold text-right">KM</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-slate-100 hover:bg-slate-50/50">
              <td className="px-4 py-3 font-medium">{report.technician || "—"}</td>
              <td className="px-4 py-3 text-slate-600">{format(new Date(report.date + "T00:00:00"), "dd/MM/yyyy")}</td>
              <td className="px-4 py-3 text-center text-slate-600">{report.travelOutStart && report.travelOutEnd ? `${report.travelOutStart} → ${report.travelOutEnd}` : "—"} {firstDay.travelOut > 0 && <><br/><span className="text-xs text-slate-400">{fmtHours(firstDay.travelOut)}</span></>}</td>
              <td className="px-4 py-3 text-center text-slate-600 font-medium">
                {report.serviceStart} → {report.serviceEnd} <br/>
                <span className="text-xs text-slate-400">{fmtHours(firstDay.service)}</span>
                {report.lunchHours && report.lunchHours > 0 ? (
                  <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200/80 mt-1 inline-block">
                    Almoço: {fmtHours(report.lunchHours)}
                  </div>
                ) : null}
              </td>
              <td className="px-4 py-3 text-center text-slate-600">{report.travelBackStart && report.travelBackEnd ? `${report.travelBackStart} → ${report.travelBackEnd}` : "—"} {firstDay.travelBack > 0 && <><br/><span className="text-xs text-slate-400">{fmtHours(firstDay.travelBack)}</span></>}</td>
              <td className="px-4 py-3 text-right text-slate-600">{report.km}</td>
            </tr>
            {sessions.map((s, i) => {
              const sTravelOut = diffHours(s.travelOutStart, s.travelOutEnd);
              const sService = diffHours(s.serviceStart, s.serviceEnd);
              const sTravelBack = diffHours(s.travelBackStart, s.travelBackEnd);
              return (
                <tr key={i} className={`border-b border-slate-100 ${i % 2 === 0 ? 'bg-slate-50/30' : ''}`}>
                  <td className="px-4 py-3 font-medium">{(s.technicianId && techByName.get(s.technicianId)) || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{format(new Date(s.date + "T00:00:00"), "dd/MM/yyyy")}</td>
                  <td className="px-4 py-3 text-center text-slate-600">{s.travelOutStart && s.travelOutEnd ? `${s.travelOutStart} → ${s.travelOutEnd}` : "—"} {sTravelOut > 0 && <><br/><span className="text-xs text-slate-400">{fmtHours(sTravelOut)}</span></>}</td>
                  <td className="px-4 py-3 text-center text-slate-600 font-medium">
                    {s.serviceStart && s.serviceEnd ? `${s.serviceStart} → ${s.serviceEnd}` : "—"}
                    {sService > 0 && <><br/><span className="text-xs text-slate-400">{fmtHours(sService)}</span></>}
                    {s.lunchHours && s.lunchHours > 0 ? (
                      <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200/80 mt-1 inline-block">
                        Almoço: {fmtHours(s.lunchHours)}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-center text-slate-600">{s.travelBackStart && s.travelBackEnd ? `${s.travelBackStart} → ${s.travelBackEnd}` : "—"} {sTravelBack > 0 && <><br/><span className="text-xs text-slate-400">{fmtHours(sTravelBack)}</span></>}</td>
                  <td className="px-4 py-3 text-right text-slate-600">{s.km}</td>
                </tr>
              );
            })}
            {sessions.length > 0 && (
              <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-800">
                <td className="px-4 py-3" colSpan={2}>Total da OS</td>
                <td className="px-4 py-3 text-center">{fmtHours(t.travelOut)}</td>
                <td className="px-4 py-3 text-center">{fmtHours(t.service)}</td>
                <td className="px-4 py-3 text-center">{fmtHours(t.travelBack)}</td>
                <td className="px-4 py-3 text-right">{t.km}</td>
              </tr>
            )}
          </tbody>
        </table>

        {totalLunchHours > 0 && (
          <div className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              Intervalo de Almoço Registrado:
              <span className="font-normal text-slate-500 ml-1.5">
                (Tempo de pausa para refeição durante o atendimento)
              </span>
            </span>
            <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded">
              {fmtHours(totalLunchHours)}
            </span>
          </div>
        )}
      </section>

      {/* FECHAMENTO DE VALORES (Se Aplicável) */}
      {includeValues && (
        <section className="mb-10 w-2/3 ml-auto" style={{ pageBreakInside: 'avoid' }}>
          <div className="bg-slate-50 rounded-lg border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex justify-between text-sm">
              <span className="text-slate-600">Horas Totais de Serviço & Deslocamento:</span>
              <span className="font-bold text-slate-800">{fmtHours(t.totalHours)}</span>
            </div>
            {showLunchDeductionDetail && totalLunchDeducted > 0 && (
              <div className="px-4 py-2.5 border-b border-slate-200 flex justify-between text-xs bg-amber-50/70 text-amber-900">
                <span className="font-semibold">Desconto de Almoço (Abatido da fatura):</span>
                <span className="font-bold text-amber-800">-{fmtHours(totalLunchDeducted)}</span>
              </div>
            )}
            <div className="px-4 py-3 border-b border-slate-200 flex justify-between text-sm">
              <span className="text-slate-600">
                {report.isPackage ? "Pacote de Serviço (Valor Fechado):" : `Apuração de Horas (${fmtCurrency(client?.hourlyRate ?? 0)}/h):`}
              </span>
              <span className="font-medium text-slate-800">{fmtCurrency(t.hoursValue)}</span>
            </div>
            {!report.isPackage && (
              <div className="px-4 py-3 border-b border-slate-200 flex justify-between text-sm">
                <span className="text-slate-600">Apuração de Deslocamento ({t.km} km × {fmtCurrency(client?.kmRate ?? 0)}):</span>
                <span className="font-medium text-slate-800">{fmtCurrency(t.kmValue)}</span>
              </div>
            )}
            <div className="px-4 py-4 bg-[#003B73]/5 flex justify-between items-center">
              <span className="font-bold text-[#003B73] uppercase tracking-wider text-sm">Total da Ordem de Serviço:</span>
              <span className="font-black text-xl text-[#003B73]">{fmtCurrency(t.total)}</span>
            </div>
          </div>
        </section>
      )}

      {/* GALERIA DE FOTOS */}
      {hasPhotos && (
        <section className="mt-8 pt-8 border-t border-slate-200" style={{ pageBreakBefore: 'always' }}>
          <h3 className="text-xl font-bold text-[#003B73] mb-6">Galeria de Evidências</h3>
          
          {beforePhotos.length > 0 && (
            <div className="mb-8">
              <h4 className="text-md font-semibold text-slate-600 mb-4 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-slate-400"></span> Antes do Serviço
              </h4>
              {renderPhotoTable(beforePhotos, "Antes")}
            </div>
          )}

          {afterPhotos.length > 0 && (
            <div className="mb-8">
              <h4 className="text-md font-semibold text-[#003B73] mb-4 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#003B73]"></span> Depois do Serviço
              </h4>
              {renderPhotoTable(afterPhotos, "Depois")}
            </div>
          )}

          {reqPhotos.length > 0 && (
            <div className="mb-8">
              <h4 className="text-md font-semibold text-amber-700 mb-4 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-500"></span> Evidências de Peças / Requisições Futuras
              </h4>
              {renderPhotoTable(reqPhotos, "Requisições")}
            </div>
          )}

          {otherPhotos.length > 0 && (
            <div>
              <h4 className="text-md font-semibold text-slate-700 mb-4 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-slate-500"></span> Outras Evidências e Anexos
              </h4>
              {renderPhotoTable(otherPhotos, "Anexo")}
            </div>
          )}
        </section>
      )}

      {/* ASSINATURA / RODAPÉ */}
      <footer className="mt-20 pt-8 border-t border-slate-200" style={{ pageBreakInside: 'avoid' }}>
        <div className="flex justify-between items-end">
          <div className="w-1/2 pr-8 flex flex-col items-center">
            {report.technicianSignature ? (
              <img src={report.technicianSignature} alt="Assinatura do Técnico" className="h-16 object-contain mb-2" />
            ) : (
              <div className="h-16 mb-2"></div>
            )}
            <div className="border-b border-slate-400 w-full mb-2"></div>
            <p className="text-xs text-center text-slate-500 uppercase tracking-wider">{report.technician || technicianName || settings.technicianName || "Técnico Responsável"}</p>
          </div>
          <div className="w-1/2 pl-8 flex flex-col items-center">
            {report.clientSignature ? (
              <img src={report.clientSignature} alt="Assinatura do Cliente" className="h-16 object-contain mb-2" />
            ) : (
              <div className="h-16 mb-2"></div>
            )}
            <div className="border-b border-slate-400 w-full mb-2"></div>
            <p className="text-xs text-center text-slate-500 uppercase tracking-wider">Assinatura do Cliente ({client?.name || "Cliente"})</p>
          </div>
        </div>
        <div className="mt-12 text-center text-xs text-slate-400">
          Documento gerado eletronicamente por {settings.companyName || "Sistema de Gestão"}
        </div>
      </footer>
    </div>
  );
});

OSReportPrint.displayName = "OSReportPrint";
