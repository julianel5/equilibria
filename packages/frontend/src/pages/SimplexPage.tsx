import React, { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  calcularSimplex,
  ApiError,
  type CriterioEntrante,
  type FraccionJSON,
  type TerminoMDTO,
  type IteracionRevisadaDTO,
  type MetodoSimplex,
  type ObjetivoSimplex,
  type RazonRevisadoDTO,
  type RazonTabularDTO,
  type SimplexResultado,
  type TablaTabularDTO,
} from '../services/api';
import SimplexTeoria from '../components/SimplexTeoria';
import GranMTeoria from '../components/GranMTeoria';
import CabeceraConGlosario from '../components/CabeceraConGlosario';
import { VARIABLES_GRAN_M, VARIABLES_SIMPLEX } from '../data/glosarioPL';
import { ajustarEtiquetas, codificarProblema, decodificarProblema } from '../data/transferenciaProblema';
import { EditorNombresVariables, InterpretacionSolucion, tieneNombres } from '../components/NombresVariables';
import AvisoOptimosMultiples from '../components/AvisoOptimosMultiples';
import Formula from '@shared/components/Formula';
import { PROBLEMAS_TIPICOS, requiereGranM, type ProblemaTipico } from '../data/problemasTipicos';
import KpiCard from '@shared/components/KpiCard';
import TabsPanel from '@shared/components/TabsPanel';
import ProcesosView from '@shared/components/ProcesosView';

interface FilaRestriccion {
  id: string;
  operador: 'LE' | 'GE' | 'EQ';
  b: string;
  coeficientes: string[];
}

type Pestana = 'calculadora' | 'procesos' | 'teoria';

const PESTANAS: { clave: Pestana; etiqueta: string }[] = [
  { clave: 'calculadora', etiqueta: 'Calculadora' },
  { clave: 'procesos', etiqueta: 'Procesos' },
  { clave: 'teoria', etiqueta: 'Teoría y Supuestos' },
];

const TEX_OPERADOR: Record<'LE' | 'GE' | 'EQ', string> = { LE: '\\le', GE: '\\ge', EQ: '=' };

/** Combinación lineal en TeX: omite ceros y los 1, y escribe "- 2X_3" en vez de "+ -2X_3". */
function texCombinacion(coeficientes: string[]): string {
  const terminos: string[] = [];
  coeficientes.forEach((texto, j) => {
    const v = texto.trim();
    if (/^[+-]?0+(?:[.,]0+)?$/.test(v)) return;
    const signo = v.startsWith('-') ? '-' : terminos.length ? '+' : '';
    const abs = v.replace(/^[+-]/, '');
    terminos.push(`${signo}${abs === '1' ? '' : texCoeficiente(abs)}x_{${j + 1}}`);
  });
  return terminos.length ? terminos.join(' ') : '0';
}

function texCoeficiente(texto: string): string {
  const v = texto.trim();
  const f = /^([+-]?\d+)\/([+-]?\d+)$/.exec(v);
  if (f) return `\\frac{${f[1]}}{${f[2]}}`;
  return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d{1,3})?$/i.test(v) ? v : '?';
}

const inputBase =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:focus:border-blue-400 dark:focus:ring-blue-500/30';

const inputCoef =
  'w-16 rounded-md border border-slate-300 bg-white px-2 py-2 text-center text-sm tabular-nums shadow-inner placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:border-blue-400 dark:focus:ring-blue-500/30';

const inputOperador =
  'w-14 appearance-none rounded-md border border-slate-300 bg-white py-2 pl-1 pr-7 text-center text-sm font-semibold shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:focus:border-blue-400 dark:focus:ring-blue-500/30';

function filasIniciales(n: number, penalizacion = false): FilaRestriccion[] {
  const base: FilaRestriccion[] = [
    { id: 'r1', operador: 'LE', b: '36', coeficientes: ['1', '2'] },
    { id: 'r2', operador: 'LE', b: '60', coeficientes: ['5', '1'] },
    ...(penalizacion ? [{ id: 'r3', operador: 'GE' as const, b: '10', coeficientes: ['1', '1'] }] : []),
  ];
  return base.map((r) => ({
    ...r,
    coeficientes: Array.from({ length: n }, (_, j) => r.coeficientes[j] ?? '1'),
  }));
}

/** Reconstruye cada fila al cambiar el número de variables, conservando valores. */
function reconciliarFilas(filas: FilaRestriccion[], n: number): FilaRestriccion[] {
  return filas.map((r) => ({
    ...r,
    coeficientes: Array.from({ length: n }, (_, j) => r.coeficientes[j] ?? '0'),
  }));
}

// ---------------------------------------------------------------------------
// Traza Tabular
// ---------------------------------------------------------------------------

/**
 * `entra`/`sale` marcan la decisión que se toma SOBRE esta tabla (columna
 * entrante y fila pivote), que el motor guarda en la tabla siguiente.
 */
function TablaTabular({ t, entra, sale, algebraico = true }: { t: TablaTabularDTO; entra: number | null; sale: number | null; algebraico?: boolean }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="min-w-full border-collapse text-sm [&_th]:border [&_th]:border-slate-300 [&_td]:border [&_td]:border-slate-300">
        <thead>
          <tr>
            <th />
            {t.variables.map((v, j) => (
              <th
                key={`${v}-${j}`}
                className={`px-2 py-1.5 text-center text-xs ${
                  j === entra ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-gray-300'
                }`}
              >
                <Formula tex={v} />
              </th>
            ))}
            <th className="px-2 py-1.5 text-center text-xs font-semibold text-slate-600 dark:text-gray-300">
              b
            </th>
          </tr>
        </thead>
        <tbody>
          {t.filas.map((fila, i) => (
            <tr key={i} className={i === sale ? 'bg-amber-50 dark:bg-amber-500/10' : ''}>
              <td className="px-2 py-1.5 text-center">
                <Formula tex={t.basica[i]} />
              </td>
              {fila.map((f, j) => {
                const esPivote = i === sale && j === entra;
                return (
                  <td
                    key={j}
                    title={`${f.num}/${f.den}`}
                    className={`px-2 py-1.5 text-center tabular-nums ${
                      esPivote
                        ? 'bg-red-100 text-base font-bold text-red-600 dark:bg-red-900/40 dark:text-red-400'
                        : 'text-slate-700 dark:text-gray-200'
                    }`}
                  >
                    <Formula tex={f.tex} />
                  </td>
                );
              })}
              <td
                title={`${t.rhs[i].num}/${t.rhs[i].den}`}
                className="px-2 py-1.5 text-center font-medium tabular-nums text-slate-800 dark:text-gray-100"
              >
                <Formula tex={t.rhs[i].tex} />
              </td>
            </tr>
          ))}
          <tr>
            <td className="px-2 py-1.5 text-center text-xs font-semibold text-slate-500 dark:text-gray-400">
              <Formula tex={'Z_j - C_j'} />
            </td>
            {t.reducidos.map((f, j) => (
              <td
                key={j}
                title={`${f.num}/${f.den}`}
                className={`px-2 py-1.5 text-center tabular-nums ${
                  j === entra ? 'text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-gray-200'
                }`}
              >
                <Formula tex={formatearM(f, t.reducidosM?.[j], algebraico)} />
              </td>
            ))}
            <td
              title={`${t.z.num}/${t.z.den}`}
              className="px-2 py-1.5 text-center font-bold tabular-nums text-slate-800 dark:text-gray-100"
            >
              <Formula tex={formatearM(t.z, t.zM, algebraico)} />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ratioTexto(r: RazonTabularDTO): React.ReactNode {
  if (r.descartada) {
    return r.denominador.dec.startsWith('-') ? 'denominador negativo → descarta' : 'denominador cero → descarta';
  }
  return (
    <>
      <Formula tex={r.numerador.tex} /> /
      <Formula tex={r.denominador.tex} /> =
      <Formula tex={r.razon!.tex} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Explicaciones de cada tabla (¿factible?, ¿óptima?, entra, sale)
// ---------------------------------------------------------------------------

type TipoExplicacion = 'factible' | 'optima' | 'entra' | 'sale';

const esArtificial = (v: string): boolean => v.startsWith('A_');
/**
 * Muestra un valor de Gran M como a + bM con fracciones exactas, usando la
 * descomposición simbólica que calcula el motor. Si no está disponible,
 * muestra el valor exacto original.
 */
function formatearM(original: FraccionJSON, termino: TerminoMDTO | null | undefined, algebraico = true): string {
  if (!termino) return original.tex;
  if (!algebraico) return termino.texNumerico;
  const { a, b } = termino;
  const aCero = a.num === '0';
  const bCero = b.num === '0';
  if (aCero && bCero) return '0';
  let mTex = '';
  if (!bCero) {
    if (b.num === '1' && b.den === '1') mTex = 'M';
    else if (b.num === '-1' && b.den === '1') mTex = '-M';
    else mTex = `${b.tex}M`;
  }
  if (bCero) return a.tex;
  if (aCero) return mTex;
  return mTex.startsWith('-') ? `${a.tex} ${mTex}` : `${a.tex} + ${mTex}`;
}
const signoFrac = (f: FraccionJSON): number => f.num === '0' ? 0 : f.num.startsWith('-') ? -1 : 1;

interface AnalisisFactibilidad {
  negativas: number[];
  artificialesPositivas: number[];
  factible: boolean;
}

function analizarFactibilidad(t: TablaTabularDTO): AnalisisFactibilidad {
  const negativas = t.rhs.flatMap((f, i) => (signoFrac(f) < 0 ? [i] : []));
  const artificialesPositivas = t.rhs.flatMap((f, i) =>
    esArtificial(t.basica[i]) && signoFrac(f) > 0 ? [i] : []
  );
  const factible = negativas.length === 0 && artificialesPositivas.length === 0;
  return { negativas, artificialesPositivas, factible };
}

interface AnalisisOptimalidad {
  violan: number[];
  optima: boolean;
}

/** Mismo criterio que el motor: MAX → óptimo si todo Z_j − C_j ≥ 0; MIN → si todo Z_j − C_j ≤ 0. */
function analizarOptimalidad(t: TablaTabularDTO, objetivo: ObjetivoSimplex): AnalisisOptimalidad {
  const usarMax = objetivo === 'max';
  const penalizada = t.zM && signoFrac(t.zM.b) !== 0;
  const violan = t.reducidos.flatMap((f, j) => {
    if (esArtificial(t.variables[j]) || t.basica.includes(t.variables[j])) return [];
    const m = t.reducidosM?.[j];
    const sm = m ? signoFrac(m.b) : 0;
    if (penalizada && sm === 0 && !t.filas.some((fila) => signoFrac(fila[j]) > 0)) return [];
    const s = sm || signoFrac(m?.a ?? f);
    return (usarMax ? s < 0 : s > 0) ? [j] : [];
  });
  return { violan, optima: !penalizada && violan.length === 0 };
}

function motivoEntrada(criterio: CriterioEntrante, objetivo: ObjetivoSimplex): string {
  return criterio === 'bland'
    ? 'la regla de Bland elige la variable elegible de menor índice'
    : `el criterio de Dantzig elige el valor más ${objetivo === 'max' ? 'negativo' : 'positivo'}`;
}

const celdaModal = 'border border-slate-200 px-2 py-1 dark:border-gray-700';

function Veredicto({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <p
      className={`mt-3 rounded-md border px-3 py-2 text-sm font-semibold ${
        ok
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-400'
          : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-500/10 dark:text-amber-400'
      }`}
    >
      {children}
    </p>
  );
}

function ExplicacionFactible({ t, infactibilidadCertificada }: { t: TablaTabularDTO; infactibilidadCertificada: boolean }) {
  const { negativas, artificialesPositivas, factible } = analizarFactibilidad(t);
  const noBasicas = t.variables.filter((v) => !t.basica.includes(v));
  return (
    <div className="space-y-3 text-sm text-slate-600 dark:text-gray-300">
      <p>
        Una solución básica es factible si todas las variables básicas toman valores{' '}
        <Formula tex="x_B = b \ge 0" />. Las variables no básicas valen 0.
      </p>
      <div className="max-w-full overflow-x-auto"><table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-slate-50 text-xs text-slate-500 dark:bg-gray-800 dark:text-gray-400">
            <th className={`${celdaModal} text-left`}>Variable básica</th>
            <th className={`${celdaModal} text-right`}>Valor (b)</th>
            <th className={`${celdaModal} text-center`}>¿≥ 0?</th>
          </tr>
        </thead>
        <tbody>
          {t.basica.map((v, i) => {
            const negativa = negativas.includes(i);
            return (
              <tr key={i} className={negativa ? 'bg-red-50 dark:bg-red-900/20' : ''}>
                <td className={celdaModal}>
                  <Formula tex={v} />
                </td>
                <td className={`${celdaModal} text-right tabular-nums`}>
                  <Formula tex={`${t.rhs[i].tex}${t.rhs[i].den !== '1' ? ` \\approx ${t.rhs[i].dec}` : ''}`} />
                </td>
                <td className={`${celdaModal} text-center font-semibold ${negativa ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {negativa ? '✗' : '✓'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
      {noBasicas.length > 0 ? (
        <p className="text-xs">
          No básicas: <Formula tex={`${noBasicas.join(' = ')} = 0`} />
        </p>
      ) : null}
      {artificialesPositivas.length > 0 ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-xs dark:bg-gray-800">
          Gran M: {artificialesPositivas.map((i) => (
            <React.Fragment key={i}>
              <Formula tex={`${t.basica[i]} = ${t.rhs[i].tex}`} />{' '}
            </React.Fragment>
          ))}
          {infactibilidadCertificada
            ? 'sigue positiva tras certificar el mínimo de la penalización: el problema original es infactible.'
            : 'todavía es positiva: esta base no representa una solución factible del problema original.'}
        </p>
      ) : null}
      <Veredicto ok={factible}>
        {negativas.length > 0
          ? `Hay ${negativas.length} valor(es) negativos en b → NO es factible.`
          : factible
            ? 'Todos los valores de b son ≥ 0 → SÍ es factible.'
            : 'b ≥ 0, pero quedan artificiales positivas → esta solución NO es factible para el problema original.'}
      </Veredicto>
    </div>
  );
}

function ExplicacionOptima({
  t,
  objetivo,
  criterioEntrante,
  algebraico,
  mejor,
  noAcotado,
  certificado,
}: {
  t: TablaTabularDTO;
  objetivo: ObjetivoSimplex;
  criterioEntrante: CriterioEntrante;
  algebraico: boolean;
  mejor: number | null;
  noAcotado: boolean;
  certificado: boolean;
}) {
  const { violan, optima: criterio } = analizarOptimalidad(t, objetivo);
  const optima = criterio && certificado && analizarFactibilidad(t).factible;
  const condicion = objetivo === 'max' ? 'Z_j - C_j \\ge 0' : 'Z_j - C_j \\le 0';
  return (
    <div className="space-y-3 text-sm text-slate-600 dark:text-gray-300">
      <p>
        Criterio de optimalidad ({objetivo === 'max' ? 'maximización' : 'minimización'}): la tabla es óptima si para
        toda variable elegible <Formula tex={condicion} /> y la solución es factible para el problema original. Un valor{' '}
        {objetivo === 'max' ? 'negativo' : 'positivo'} indica que esa variable, al entrar, todavía mejora Z.
      </p>
      {!algebraico && t.reducidosM ? (
        <p>Los valores se muestran con M = 1000. La condición de optimalidad se verifica con M simbólica.</p>
      ) : null}
      <div className="max-w-full overflow-x-auto"><table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-slate-50 text-xs text-slate-500 dark:bg-gray-800 dark:text-gray-400">
            <th className={`${celdaModal} text-left`}>Variable</th>
            <th className={`${celdaModal} text-right`}>
              <Formula tex="Z_j - C_j" />
            </th>
            <th className={`${celdaModal} text-center`}>¿Candidata a entrar?</th>
          </tr>
        </thead>
        <tbody>
          {t.variables.map((v, j) => {
            const viola = violan.includes(j);
            const basica = t.basica.includes(v);
            return (
              <tr key={j} className={j === mejor ? 'bg-blue-50 dark:bg-blue-500/10' : ''}>
                <td className={celdaModal}>
                  <Formula tex={v} />
                  {basica ? <span className="ml-1 text-xs text-slate-400">(básica)</span> : null}
                </td>
                <td className={`${celdaModal} text-right tabular-nums`}>
                  <Formula tex={formatearM(t.reducidos[j], t.reducidosM?.[j], algebraico)} />
                </td>
                <td className={`${celdaModal} text-center ${viola ? 'font-semibold text-blue-700 dark:text-blue-400' : ''}`}>
                  {viola ? 'Sí' : 'No'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
      <p className="text-xs">
        Valor actual de la función objetivo: <Formula tex={`Z = ${formatearM(t.z, t.zM, algebraico)}`} />
      </p>
      <Veredicto ok={optima}>
        {optima ? (
          <>Ningún <Formula tex="Z_j - C_j" /> viola la condición → SÍ es óptima. Z* = <Formula tex={t.z.tex} /></>
        ) : (
          <>
            {violan.length ? `${violan.length} variable(s) pueden mejorar el objetivo.` :
              'No se ha certificado un óptimo factible para el problema original.'}{' '}
            {mejor !== null ? (
              <>
                Candidata a entrar: <Formula tex={t.variables[mejor]} /> (
                <Formula tex={`Z_j - C_j = ${formatearM(t.reducidos[mejor], t.reducidosM?.[mejor], algebraico)}`} />; {motivoEntrada(criterioEntrante, objetivo)}).
              </>
            ) : null}
            {noAcotado ? ' Sin embargo, su columna no tiene ningún coeficiente positivo: el problema es no acotado.' : ''}
          </>
        )}
      </Veredicto>
    </div>
  );
}

function ExplicacionEntra({ t, decision, objetivo, criterioEntrante, algebraico }: {
  t: TablaTabularDTO;
  decision: TablaTabularDTO;
  objetivo: ObjetivoSimplex;
  criterioEntrante: CriterioEntrante;
  algebraico: boolean;
}) {
  const { violan } = analizarOptimalidad(t, objetivo);
  const e = decision.columnaEntrante!;
  return (
    <div className="space-y-3 text-sm text-slate-600 dark:text-gray-300">
      <p>
        Entre las columnas que mejoran el objetivo, {motivoEntrada(criterioEntrante, objetivo)} en la fila <Formula tex="Z_j - C_j" />.
      </p>
      {t.reducidosM ? (
        <p>
          En Gran M se compara primero el coeficiente de M y luego la constante. Si queda una artificial positiva,
          se omiten los rayos que solo mejoran la parte sin M.
          {!algebraico ? ' M = 1000 se usa solo para mostrar los valores.' : ''}
        </p>
      ) : null}
      <div className="rounded-md bg-slate-50 px-3 py-2 dark:bg-gray-800">
        <Formula
          display
          tex={`\\left\\{${violan.map(j => `\\underbrace{${formatearM(t.reducidos[j], t.reducidosM?.[j], algebraico)}}_{${t.variables[j]}}`).join(',\\; ')}\\right\\}`}
        />
      </div>
      <Veredicto ok>
        Entra <Formula tex={t.variables[e]} /> (columna pivote, en azul en la tabla).
      </Veredicto>
    </div>
  );
}

function ExplicacionSale({ t, decision }: { t: TablaTabularDTO; decision: TablaTabularDTO }) {
  const e = decision.columnaEntrante!;
  const sal = decision.filaSaliente!;
  const ratios = decision.ratios ?? [];
  const noAcotado = sal < 0;
  return (
    <div className="space-y-3 text-sm text-slate-600 dark:text-gray-300">
      <p>
        Prueba de la razón mínima con la columna de <Formula tex={t.variables[e]} />: para cada fila con{' '}
        <Formula tex="a_{ie} > 0" /> se calcula <Formula tex="b_i / a_{ie}" />. Sale la variable de la fila con la
        menor razón, porque es la primera que llega a 0 y así ninguna variable básica se vuelve negativa (se mantiene la
        factibilidad). Si hay empate, sale la variable básica de menor índice.
      </p>
      <div className="max-w-full overflow-x-auto"><table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-slate-50 text-xs text-slate-500 dark:bg-gray-800 dark:text-gray-400">
            <th className={`${celdaModal} text-left`}>Básica</th>
            <th className={`${celdaModal} text-right`}>
              <Formula tex="b_i" />
            </th>
            <th className={`${celdaModal} text-right`}>
              <Formula tex="a_{ie}" />
            </th>
            <th className={`${celdaModal} text-right`}>
              <Formula tex="b_i / a_{ie}" />
            </th>
          </tr>
        </thead>
        <tbody>
          {ratios.map((r) => (
            <tr key={r.fila} className={r.fila === sal ? 'bg-amber-50 dark:bg-amber-500/10' : ''}>
              <td className={celdaModal}>
                <Formula tex={r.variable} />
              </td>
              <td className={`${celdaModal} text-right tabular-nums`}>
                <Formula tex={r.numerador.tex} />
              </td>
              <td className={`${celdaModal} text-right tabular-nums`}>
                <Formula tex={r.denominador.tex} />
              </td>
              <td className={`${celdaModal} text-right tabular-nums ${r.descartada ? 'text-xs text-red-500 dark:text-red-400' : ''}`}>
                {r.descartada ? (
                  signoFrac(r.denominador) < 0 ? 'a < 0 → no se considera' : 'a = 0 → no se considera'
                ) : (
                  <Formula tex={`${r.numerador.tex} / ${r.denominador.tex} = ${r.razon!.tex}${r.razon!.den !== '1' ? ` \\approx ${r.razon!.dec}` : ''}`} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {noAcotado ? (
        <Veredicto ok={false}>
          Ningún <Formula tex="a_{ie}" /> es positivo: <Formula tex={t.variables[e]} /> puede crecer sin límite → el
          problema es no acotado.
        </Veredicto>
      ) : (
        <Veredicto ok>
          Razón mínima = <Formula tex={ratios[sal].razon!.tex} /> en la fila de <Formula tex={ratios[sal].variable} /> →
          sale <Formula tex={ratios[sal].variable} />. Pivote = <Formula tex={t.filas[sal][e].tex} />.
        </Veredicto>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Traza Revisada
// ---------------------------------------------------------------------------

function matrizTex(M: FraccionJSON[][]): string {
  return `\\begin{bmatrix} ${M.map((fil) => fil.map((f) => f.tex).join(' & ')).join(' \\\\ ')} \\end{bmatrix}`;
}

function vectorTex(v: FraccionJSON[]): string {
  return `\\begin{bmatrix} ${v.map((f) => f.tex).join(' \\\\ ')} \\end{bmatrix}`;
}

function filaVectorTex(v: string[]): string {
  return `\\begin{bmatrix} ${v.join(' & ')} \\end{bmatrix}`;
}


function razonRevisadoTexto(r: RazonRevisadoDTO): React.ReactNode {
  if (r.descartada) {
    return r.d.dec.startsWith('-') ? 'd negativo → descarta' : 'd cero → descarta';
  }
  return (
    <>
      <Formula tex={r.valorBase.tex} /> /
      <Formula tex={r.d.tex} /> =
      <Formula tex={r.razon!.tex} />
    </>
  );
}

function IteracionRevisada({ it, objetivo, algebraico }: { it: IteracionRevisadaDTO; objetivo: ObjetivoSimplex; algebraico: boolean }) {
  const entrante = it.variableEntrante;
  const penalizado = it.cBM.some(c => signoFrac(c.b) !== 0) || it.costosReducidos.some(c => signoFrac(c.cjM.b) !== 0);
  const mostrar = (f: FraccionJSON, m: TerminoMDTO) => formatearM(f, penalizado ? m : null, algebraico);
  const cb = filaVectorTex(it.cB.map((f, i) => mostrar(f, it.cBM[i])));
  const y = filaVectorTex(it.y.map((f, i) => mostrar(f, it.yM[i])));
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm  dark:border-gray-700 dark:bg-gray-800">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-base font-semibold text-slate-700  dark:text-gray-100">
          Iteración {it.iteracion}
        </h4>
        {entrante ? (
          <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-600  dark:bg-blue-500/15 dark:text-blue-400">
            Entra <Formula tex={entrante} /> · {it.variableSaliente
              ? <>Sale <Formula tex={it.variableSaliente} /></> : 'Sin variable saliente'}
          </span>
        ) : (
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-500  dark:bg-gray-700 dark:text-gray-400">
            Base inicial: <Formula tex={it.basica.join(',\\; ')} />
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <div className="rounded-md bg-slate-50 px-3 py-2  dark:bg-gray-900">
            <p className="mb-1 text-xs font-medium text-slate-500  dark:text-gray-400">
              Inversa de la base <Formula tex="B^{-1}" />
            </p>
             <Formula display tex={matrizTex(it.BInv)} />
          </div>
          <div className="rounded-md bg-slate-50 px-3 py-2  dark:bg-gray-900">
            <p className="mb-1 text-xs font-medium text-slate-500  dark:text-gray-400">
              Multiplicadores <Formula tex="y^T = c_B B^{-1}" />
            </p>
             <Formula display tex={`${cb} \\cdot ${matrizTex(it.BInv)} = ${y}`} />
          </div>
          <div className="rounded-md bg-slate-50 px-3 py-2  dark:bg-gray-900">
            <p className="mb-1 text-xs font-medium text-slate-500  dark:text-gray-400">
              Lados básicos <Formula tex="b_B = B^{-1} b" /> y valor <Formula tex="Z" />
            </p>
             <Formula display tex={`Z = ${cb} \\cdot ${vectorTex(it.bi)} = ${mostrar(it.z, it.zM)}`} />
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          <div className="rounded-md bg-slate-50 px-3 py-2  dark:bg-gray-900">
            <p className="mb-2 text-xs font-medium text-slate-500  dark:text-gray-400">
              Costos reducidos <Formula tex={it.columnaEntrante === null ? '\\bar{c}_j' : ''} />
            </p>
            <div className="max-w-full overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-300 text-left text-xs text-slate-400  dark:border-gray-600">
                    <th className="pr-3 py-1">Variable</th>
                    <th className="pr-3 py-1 text-right"><Formula tex="c_j" /></th>
                    <th className="py-1 text-right">
                      <Formula tex={'\\bar c_j'} />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {it.costosReducidos.map((c) => {
                    const esEntrante = c.variable === entrante;
                    return (
                      <tr key={c.variable} className="border-b border-slate-100 last:border-0  dark:border-gray-700">
                        <td className="pr-3 py-1 text-slate-700  dark:text-gray-200">
                          <Formula tex={c.variable} />
                          {esEntrante ? ' ←' : ''}
                        </td>
                        <td className="pr-3 py-1 text-right tabular-nums text-slate-600  dark:text-gray-300">
                          <Formula tex={mostrar(c.cj, c.cjM)} />
                        </td>
                        <td
                          className={`py-1 text-right tabular-nums ${
                            esEntrante ? 'font-bold text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-gray-200'
                          }`}
                        >
                          <Formula tex={mostrar(c.cr, c.crM)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {it.ratios ? (
            <div className="rounded-md bg-slate-50 px-3 py-2  dark:bg-gray-900">
              <p className="mb-2 text-xs font-medium text-slate-500  dark:text-gray-400">
                Razón mínima con <Formula tex="d = B^{-1} a_e" />
              </p>
              <div className="max-w-full overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-xs text-slate-400  dark:border-gray-600">
                      <th className="pr-3 py-1">Fila</th>
                      <th className="pr-3 py-1 text-right"><Formula tex="b_B" /></th>
                      <th className="pr-3 py-1 text-right">d</th>
                      <th className="py-1 text-right"><Formula tex="b_B / d" /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {it.ratios.map((r) => (
                      <tr
                        key={r.fila}
                        className={`border-b border-slate-100 last:border-0 dark:border-gray-700 ${
                          r.fila === it.filaSaliente ? 'bg-amber-50 dark:bg-amber-500/10' : ''
                        }`}
                      >
                        <td className="pr-3 py-1 text-slate-700  dark:text-gray-200">
                          <Formula tex={r.variable} />
                        </td>
                        <td className="pr-3 py-1 text-right tabular-nums text-slate-600  dark:text-gray-300">
                          <Formula tex={r.valorBase.tex} />
                        </td>
                        <td
                          className={`pr-3 py-1 text-right tabular-nums ${
                            signoFrac(r.d) <= 0 ? 'text-red-500 dark:text-red-400' : 'text-slate-600 dark:text-gray-300'
                          }`}
                        >
                          <Formula tex={r.d.tex} />
                        </td>
                        <td
                          className={`py-1 text-right text-xs ${
                            r.descartada ? 'text-red-500 dark:text-red-400' : 'font-medium tabular-nums text-slate-700 dark:text-gray-200'
                          }`}
                        >
                          {razonRevisadoTexto(r)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <p className="mt-3 text-xs text-slate-400  dark:text-gray-500">
        Z = <Formula tex={it.z.tex} />
        {' · óptimo cuando ningún '}
        <Formula tex={objetivo === 'max' ? '\\bar c_j > 0' : '\\bar c_j < 0'} />
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------------

export default function SimplexPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const esGranM = location.pathname === '/pl/penalizacion';
  const [transferido] = useState(() => {
    const data = searchParams.get('data');
    try {
      return data ? decodificarProblema(data) : null;
    } catch {
      return null;
    }
  });
  const [metodo, setMetodo] = useState<MetodoSimplex>(transferido?.metodo ?? 'tabular');
  const [objetivo, setObjetivo] = useState<ObjetivoSimplex>(transferido?.objetivo ?? 'max');
  const [criterioEntrante, setCriterioEntrante] = useState<CriterioEntrante>(
    transferido?.criterioEntrante ?? 'dantzig'
  );
  const [n, setN] = useState(String(transferido?.n ?? 2));
  const [coefsObj, setCoefsObj] = useState<string[]>(transferido?.coefsObj ?? ['10', '8']);
  const [filas, setFilas] = useState<FilaRestriccion[]>(() => transferido?.filas ?? filasIniciales(2, esGranM));
  /** Nombre de cada variable de decisión ('' = sin nombre). */
  const [etiquetas, setEtiquetas] = useState<string[]>(() => ajustarEtiquetas(transferido?.etiquetas, coefsObj.length));
  const [resultado, setResultado] = useState<SimplexResultado | null>(null);
  const [cargando, setCargando] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [pestana, setPestana] = useState<Pestana>('calculadora');
  const [modalProblema, setModalProblema] = useState<ProblemaTipico | null>(null);
  const [explicacionModal, setExplicacionModal] = useState<{ tipo: TipoExplicacion; indice: number } | null>(null);
  const [vistaAlgebraica, setVistaAlgebraica] = useState(true);
  const versionCalculo = useRef(0);
  const muestraCriterio = metodo === 'tabular' || esGranM;

  const numVariables = useMemo(() => {
    const v = Number.parseInt(n, 10);
    return Number.isFinite(v) ? Math.min(Math.max(v, 1), 12) : 1;
  }, [n]);

  const requierePenalizacion = useMemo(
    () => !esGranM && filas.some((r) => r.operador === 'GE' || r.operador === 'EQ'),
    [filas, esGranM]
  );

  // Los datos transferidos ya están cargados en el formulario.
  useEffect(() => {
    if (transferido && searchParams.has('data')) navigate(location.pathname, { replace: true });
  }, [transferido, searchParams, navigate, location.pathname]);

  // Mantiene los arreglos sincronizados con el número de variables elegido.
  useEffect(() => {
    setCoefsObj((prev) =>
      Array.from({ length: numVariables }, (_, j) => prev[j] ?? '0')
    );
    setFilas((prev) => reconciliarFilas(prev, numVariables));
    setEtiquetas((prev) => ajustarEtiquetas(prev, numVariables));
  }, [numVariables]);

  const actualizarCoefObj = (j: number, valor: string) =>
    setCoefsObj((prev) => prev.map((v, i) => (i === j ? valor : v)));

  const actualizarFila = (
    id: string,
    campo: 'operador' | 'b' | 'coeficientes',
    valor: string,
    j?: number
  ) =>
    setFilas((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        if (campo === 'coeficientes' && j !== undefined) {
          return { ...r, coeficientes: r.coeficientes.map((v, i) => (i === j ? valor : v)) };
        }
        return { ...r, [campo]: valor };
      })
    );

  const agregarFila = () =>
    setFilas((prev) => [
      ...prev,
      {
        id: `r${prev.length + 1}`,
        operador: 'LE',
        b: '1',
        coeficientes: Array.from({ length: numVariables }, () => '1'),
      },
    ]);

  const eliminarFila = (id: string) => setFilas((prev) => prev.filter((r) => r.id !== id));

  /** Lleva un problema típico con restricciones ≥ o = a la página de Gran M, ya cargado. */
  const abrirEnGranM = (problema: ProblemaTipico) =>
    navigate(
      `/pl/penalizacion?data=${codificarProblema({
        metodo: problema.metodo,
        criterioEntrante,
        objetivo: problema.objetivo,
        n: problema.variables.length,
        coefsObj: problema.coeficientesObjetivo,
        filas: problema.restricciones.map((r, idx) => ({ id: `r${idx + 1}`, operador: r.operador, b: r.b, coeficientes: r.coeficientes })),
        etiquetas: problema.etiquetas,
      })}`
    );

  const aplicarProblemaTipico = (problema: ProblemaTipico) => {
    setMetodo(problema.metodo);
    setObjetivo(problema.objetivo);
    setN(problema.variables.length.toString());
    setCoefsObj(problema.coeficientesObjetivo);
    setEtiquetas(ajustarEtiquetas(problema.etiquetas, problema.variables.length));
    setFilas(
      problema.restricciones.map((r, idx) => ({
        id: `r${idx + 1}`,
        operador: r.operador,
        b: r.b,
        coeficientes: r.coeficientes,
      }))
    );
    setResultado(null);
    setCargando(false);
    setErrors([]);
    setPestana('calculadora');
    versionCalculo.current += 1;
  };

  const calcular = async (criterio = criterioEntrante) => {
    const version = ++versionCalculo.current;
    setResultado(null);
    setErrors([]);
    setExplicacionModal(null);
    if (requierePenalizacion) {
      setCargando(false);
      return;
    }

    const hayVacio = [...coefsObj, ...filas.flatMap((r) => [...r.coeficientes, r.b])].some(
      (v) => v.trim() === ''
    );
    if (hayVacio) {
      setErrors(['Todos los coeficientes y lados derechos deben estar llenos.']);
      setCargando(false);
      return;
    }

    setCargando(true);
    try {
      const res = await calcularSimplex({
        metodo,
        objetivo,
        criterioEntrante: muestraCriterio ? criterio : undefined,
        funcionObjetivo: coefsObj,
        restricciones: filas.map((r) => ({ coeficientes: r.coeficientes, tipo: r.operador, b: r.b })),
      });
      if (version === versionCalculo.current) setResultado(res);
    } catch (e) {
      if (version !== versionCalculo.current) return;
      let mensaje = '';
      if (e instanceof ApiError) {
        const issues = e.issues.map((i) => i.message);
        mensaje = issues.length > 0 ? issues.join(' · ') : e.message;
      } else {
        mensaje = e instanceof Error ? e.message : 'Error inesperado al resolver el problema.';
      }
      setErrors((prev) => (mensaje && !prev.includes(mensaje) ? [...prev, mensaje] : prev));
    } finally {
      if (version === versionCalculo.current) setCargando(false);
    }
  };

  useEffect(() => {
    void calcular();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void calcular();
  };

  const cabecera = (
    <CabeceraConGlosario variables={esGranM ? VARIABLES_GRAN_M : VARIABLES_SIMPLEX}>
      <h1 className="text-2xl font-bold text-slate-800 dark:text-gray-100">{esGranM ? 'Método de Penalización (Gran M)' : 'Método Simplex'}</h1>
      <p className="mt-1 text-sm text-slate-500  dark:text-gray-400">
        Programación Lineal en forma estándar: Simplex Tabular y Revisado con fracciones exactas.
      </p>
    </CabeceraConGlosario>
  );

  if (pestana === 'teoria') {
    return (
      <div className="space-y-6">
        {cabecera}
        <TabsPanel
          pestanas={PESTANAS}
          activa={pestana}
          onCambio={(c) => setPestana(c as Pestana)}
          ariaLabel="Secciones del método simplex"
        />
        {location.pathname === '/pl/penalizacion' ? <GranMTeoria /> : <SimplexTeoria />}
      </div>
    );
  }

  if (pestana === 'procesos') {
    return (
      <div className="space-y-6">
        {cabecera}
        <TabsPanel
          pestanas={PESTANAS}
          activa={pestana}
          onCambio={(c) => setPestana(c as Pestana)}
          ariaLabel="Secciones del método simplex"
        />
        {resultado ? (
          <ProcesosView
            procesos={resultado.procesos}
            encabezado="Procesos paso a paso"
            descripcion="Estandarización, tableaus (o bloques matriciales del revisado) y condición de óptimo de cada iteración."
          />
        ) : (
          <div className="mx-auto flex max-w-md flex-col items-center gap-2 rounded-lg border border-slate-200 bg-white p-8 text-center shadow-md  dark:border-gray-700 dark:bg-gray-800">
            <p className="text-sm text-slate-500  dark:text-gray-400">
              Aún no hay procesos: resuelve un problema en la pestaña Calculadora.
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {cabecera}

      <TabsPanel
        pestanas={PESTANAS}
        activa={pestana}
        onCambio={(c) => setPestana(c as Pestana)}
        ariaLabel="Secciones del método simplex"
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[460px_minmax(0,1fr)]">
        {/* Formulario */}
         <section className="min-w-0 rounded-lg border border-slate-200 bg-white p-5 shadow-md dark:border-gray-700 dark:bg-gray-800">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-700  dark:text-gray-100">Configuración del problema</h2>
              <p className="text-sm text-slate-400 dark:text-gray-500">
                {location.pathname === '/pl/penalizacion' ? 'Método de Gran M para restricciones ≥, = con variables artificiales.' : 'Soporta ≤, ≥, = con b ≥ 0 (Gran M / Penalización).'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setModalProblema(PROBLEMAS_TIPICOS[0])}
                className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
              >
                Problemas típicos
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="mb-1 block text-xs text-slate-500  dark:text-gray-400">Método</span>
                <select
                  aria-label="Método"
                  value={metodo}
                  onChange={(e) => setMetodo(e.target.value as MetodoSimplex)}
                  className={inputBase}
                >
                  <option value="tabular">Tabular</option>
                  <option value="revisado">Revisado</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-slate-500  dark:text-gray-400">Optimización</span>
                <select
                  aria-label="Tipo de optimización"
                  value={objetivo}
                  onChange={(e) => setObjetivo(e.target.value as ObjetivoSimplex)}
                  className={inputBase}
                >
                  <option value="max">MAX</option>
                  <option value="min">MIN</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-slate-500  dark:text-gray-400">Variables (n)</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  aria-label="Número de variables"
                  value={n}
                  onChange={(e) => setN(e.target.value)}
                  className={inputBase}
                />
              </label>
            </div>

            {muestraCriterio ? (
              <label className="block">
                <span className="mb-1 block text-xs text-slate-500 dark:text-gray-400">Criterio de variable entrante</span>
                <select
                  value={criterioEntrante}
                  onChange={(e) => {
                    const criterio = e.target.value as CriterioEntrante;
                    setCriterioEntrante(criterio);
                    void calcular(criterio);
                  }}
                  className={inputBase}
                >
                  <option value="dantzig">Criterio de Dantzig (Más negativo/positivo)</option>
                  <option value="bland">Regla de Bland (Menor índice)</option>
                </select>
              </label>
            ) : null}

            {/* Función objetivo */}
             <fieldset className="min-w-0">
               <legend className="mb-2 block text-sm font-medium text-slate-600  dark:text-gray-300">
                 Función objetivo <Formula tex={'Z = \\sum c_j x_j'} />
              </legend>
              <div className="flex flex-wrap items-center gap-2">
                {coefsObj.map((v, j) => (
                  <label key={j} className="flex items-center gap-1">
                    <input
                      type="text"
                      required
                      aria-label={`Coeficiente de x${j + 1}`}
                      value={v}
                      onChange={(e) => actualizarCoefObj(j, e.target.value)}
                      className={inputCoef}
                    />
                    <span className="text-sm font-medium text-slate-600  dark:text-gray-300">
                       <Formula tex={`x_{${j + 1}}`} />
                    </span>
                    {j < coefsObj.length - 1 ? <span className="text-sm text-slate-400">+</span> : null}
                  </label>
                ))}
              </div>
               <div className="mt-2 rounded-md bg-slate-50 px-3 py-2  dark:bg-gray-900">
                 <Formula
                   display
                   tex={`${objetivo === 'max' ? '\\max' : '\\min'} \\; Z = ${texCombinacion(coefsObj)}`}
                />
              </div>
              <div className="mt-2">
                <EditorNombresVariables etiquetas={etiquetas} onCambio={setEtiquetas} />
              </div>
            </fieldset>

            {/* Restricciones */}
             <fieldset className="min-w-0">
               <legend className="mb-2 block text-sm font-medium text-slate-600  dark:text-gray-300">
                 Restricciones
              </legend>
              <div className="space-y-2">
                {filas.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-md border border-slate-200 bg-slate-50 p-2  dark:border-gray-700 dark:bg-gray-900"
                  >
                    {r.coeficientes.map((v, j) => (
                      <span key={j} className="flex items-center gap-1">
                        <input
                          type="text"
                          required
                          placeholder="0"
                          aria-label={`Coeficiente x${j + 1} de ${r.id}`}
                          value={v}
                          onChange={(e) => actualizarFila(r.id, 'coeficientes', e.target.value, j)}
                          className={inputCoef}
                        />
                        <span className="whitespace-nowrap text-sm font-medium text-slate-500  dark:text-gray-400">
                           <Formula tex={`x_{${j + 1}}`} />
                        </span>
                        {j < r.coeficientes.length - 1 ? <span className="text-sm text-slate-400">+</span> : null}
                      </span>
                    ))}
                    <span className="relative inline-flex">
                      <select
                        aria-label={`Operador de ${r.id}`}
                        value={r.operador}
                        onChange={(e) => actualizarFila(r.id, 'operador', e.target.value as FilaRestriccion['operador'])}
                        className={inputOperador}
                      >
                        <option value="LE">≤</option>
                        <option value="GE">≥</option>
                        <option value="EQ">=</option>
                      </select>
                      <svg
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        aria-hidden="true"
                        className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500  dark:text-gray-400"
                      >
                        <path
                          fillRule="evenodd"
                          d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
                          clipRule="evenodd"
                        />
                      </svg>
                    </span>
                    <input
                      type="text"
                      required
                      placeholder="0"
                      aria-label={`Lado derecho de ${r.id}`}
                      value={r.b}
                      onChange={(e) => actualizarFila(r.id, 'b', e.target.value)}
                      className={inputCoef}
                    />
                    <button
                      type="button"
                      aria-label={`Eliminar restricción ${r.id}`}
                      onClick={() => eliminarFila(r.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-red-500  hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/30"
                      title="Eliminar restricción"
                    >
                      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-4 w-4">
                        <path
                          fillRule="evenodd"
                          d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 1 0 .23 1.482l.149-.022.841 10.518A2.75 2.75 0 0 0 7.596 19h4.807a2.75 2.75 0 0 0 2.742-2.53l.841-10.52.149.023a.75.75 0 0 0 .23-1.482A41.03 41.03 0 0 0 14 4.193V3.75A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4ZM8.58 7.72a.75.75 0 0 0-1.5.06l.3 7.5a.75.75 0 1 0 1.5-.06l-.3-7.5Zm4.34.06a.75.75 0 1 0-1.5-.06l-.3 7.5a.75.75 0 1 0 1.5.06l.3-7.5Z"
                          clipRule="evenodd"
                        />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={agregarFila}
                className="mt-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-600  hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-500/10 dark:text-blue-400 dark:hover:bg-blue-500/20"
              >
                + Agregar restricción
              </button>
            </fieldset>

            <button
              type="submit"
              disabled={cargando}
              className="w-full rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white shadow-md  hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cargando ? 'Resolviendo…' : 'Resolver Problema'}
            </button>
          </form>

          {/* Alerta de restricciones ≥ / = */}
           {requierePenalizacion ? (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm  dark:border-amber-800 dark:bg-amber-500/10"
            >
              <p className="font-bold text-amber-700  dark:text-amber-400">
                Restricciones ≥ o = → No resoluble con Simplex estándar
              </p>
              <p className="mt-1 text-amber-700  dark:text-amber-300">
                El método Simplex estándar resuelve únicamente restricciones de tipo ≤ con b ≥ 0. Las
                restricciones de tipo ≥ o = requieren variables artificiales (base artificial), que se
                tratan con el método de <strong>Penalización (Gran M)</strong>. Para resolver este
                problema, ve a la sección{' '}
                <button
                  type="button"
                  onClick={() => {
                    navigate(
                      `/pl/penalizacion?data=${codificarProblema({ metodo, criterioEntrante, objetivo, n, coefsObj, filas, etiquetas })}`
                    );
                  }}
                  className="font-semibold underline hover:text-amber-900 dark:hover:text-amber-100"
                >
                  Ir al Método de Penalización (Gran M)
                </button>{' '}
                donde puedes introducir el mismo modelo y obtener la solución.
              </p>
            </div>
          ) : null}

          {errors.length > 0 ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm  dark:border-red-900 dark:bg-red-900/20"
            >
              <svg
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600  dark:text-red-400"
              >
                <path
                  fillRule="evenodd"
                  d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                  clipRule="evenodd"
                />
              </svg>
              <ul className="mt-0.5 list-disc space-y-1 pl-5 font-semibold text-red-600  dark:text-red-400">
                {errors.map((msg) => (
                  <li key={msg}>{msg}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Resultados */}
         <section className="min-w-0">
          {cargando && !resultado && errors.length === 0 && !requierePenalizacion ? (
            <div className="mx-auto flex max-w-md flex-col items-center gap-2 rounded-lg border border-slate-200 bg-white p-8 text-center shadow-md  dark:border-gray-700 dark:bg-gray-800">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600 dark:border-gray-700 dark:border-t-blue-400" />
              <p className="text-sm text-slate-500  dark:text-gray-400">Resolviendo el problema…</p>
            </div>
          ) : null}

          {requierePenalizacion ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-amber-400 bg-white p-8 text-center shadow-md  dark:border-gray-700 dark:bg-gray-800">
              <p className="text-3xl">🛠️</p>
              <p className="text-lg font-semibold text-slate-700 dark:text-gray-100">
                Gran M / Penalización
              </p>
              <p className="max-w-sm text-sm text-slate-500 dark:text-gray-400">
                Para restricciones ≥ o = con b ≥ 0 se añaden variables artificiales (Gran M). Asegúrate de tener una base factible.
              </p>
            </div>
          ) : null}

          {resultado && !requierePenalizacion ? (
            <>
              <h2 className="mb-3 text-lg font-semibold text-slate-700  dark:text-gray-100">
                Resultados — {objetivo === 'max' ? 'maximización' : 'minimización'}
              </h2>

              {resultado.estado === 'no-acotado' ? (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm  dark:border-amber-800 dark:bg-amber-500/10"
                >
                  <p className="font-bold text-amber-700  dark:text-amber-400">Problema no acotado</p>
                  <p className="mt-1 text-amber-700  dark:text-amber-300">
                     Existe una dirección factible que mejora la función objetivo sin límite.
                  </p>
                </div>
              ) : null}

              {resultado.estado === 'limite-iteraciones' && (
                <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-800 dark:bg-amber-500/10">
                  <strong>Límite de iteraciones (inconcluso)</strong>
                  <p>No se certificó un óptimo. La traza muestra los pivotes realizados.</p>
                </div>
              )}
              {resultado.estado === 'infactible' ? (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm  dark:border-red-800 dark:bg-red-500/10"
                >
                  <p className="font-bold text-red-700  dark:text-red-400">Problema infactible</p>
                  <p className="mt-1 text-red-700  dark:text-red-300">
                    Al certificar el mínimo de la penalización queda una variable artificial positiva:
                    no existe ninguna solución que cumpla todas las restricciones a la vez.
                  </p>
                </div>
              ) : null}

               {resultado.estado === 'optimo' && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <KpiCard
                  highlight
                  large
                  title="Valor óptimo Z*"
                   value={{ tex: resultado.valorObjetivo.tex }}
                  formula={'Z^{*} = c_B x_B^{*}'}
                  tone="amber"
                  description="Mejor valor finito de la función objetivo, calculado con fracciones exactas."
                />
                <KpiCard
                  title="Solución óptima x*"
                   value={{ tex: `\\left(${resultado.solucion.map(f => f.tex).join(',\\; ')}\\right)` }}
                  formula={'x^{*} = (x_1, \\dots, x_n)'}
                  tone="emerald"
                  description="Valor de cada variable de decisión; las ausentes de la base valen 0."
                />
                <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-600 dark:bg-gray-800">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">Base final</p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                    {resultado.basicaFinal.map((v, i) => {
                       return (
                         <span key={i}>
                           <Formula tex={v} />
                          {i < resultado.basicaFinal.length - 1 ? ', ' : ''}
                        </span>
                      );
                    })}
                  </p>
                  <div className="mt-3 rounded-md border border-transparent bg-gray-100 px-3 py-2 text-gray-800 dark:border dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200">
                     <Formula tex={'B = \\{ x_B \\}'} />
                   </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400 dark:text-gray-500">
                    Conjunto de variables básicas en el vértice óptimo (holguras incluidas).
                  </p>
                </div>
                <KpiCard
                  title="Iteraciones"
                  value={`${resultado.metodo === 'tabular' ? resultado.tablas.length - 1 : resultado.revisado.length - 1}`}
                  formula={metodo === 'tabular' ? 'T_k' : 'B^{-1}_k'}
                  tone="slate"
                   description="Número de pivotes necesarios para alcanzar el óptimo."
                 />
               </div>}

              {resultado.estado === 'optimo' && resultado.optimosMultiples ? (
                <AvisoOptimosMultiples
                  om={resultado.optimosMultiples}
                  solucion={resultado.solucion}
                  valorObjetivo={resultado.valorObjetivo}
                  etiquetas={etiquetas}
                />
              ) : null}

              {resultado.estado === 'optimo' && tieneNombres(etiquetas) ? (
                <InterpretacionSolucion
                  solucion={resultado.solucion}
                  valorObjetivo={resultado.valorObjetivo}
                  etiquetas={etiquetas}
                  objetivo={resultado.objetivo}
                />
              ) : null}

              {resultado.estado === 'optimo' ? (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-500/10">
                  <p className="text-sm text-emerald-800 dark:text-emerald-300">
                    ¿Qué pasa si cambian los recursos o los coeficientes? Lleva este problema al análisis de
                    sensibilidad para ver precios sombra, holguras y rangos.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/pl/sensibilidad?data=${codificarProblema({ objetivo, n, coefsObj, filas, etiquetas })}`
                      )
                    }
                    className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    Análisis de sensibilidad →
                  </button>
                </div>
              ) : null}

              {/* Traza */}
              {esGranM ? (
                <div className="mb-3 mt-6 flex items-center gap-2">
                  <label className="text-sm font-medium text-slate-600 dark:text-gray-300">
                    Vista:
                  </label>
                  <button
                    type="button"
                    onClick={() => setVistaAlgebraica((v) => !v)}
                    className={`rounded-md border px-3 py-1 text-sm font-medium ${
                      vistaAlgebraica
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'
                        : 'border-slate-300 bg-white text-slate-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'
                    }`}
                  >
                    {vistaAlgebraica ? 'Algebraica (a + bM)' : 'Numérica (M = 1000)'}
                  </button>
                </div>
              ) : null}
              <div className="mt-4 rounded-lg border border-slate-200 bg-white p-5 shadow-md  dark:border-gray-700 dark:bg-gray-800">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-slate-700  dark:text-gray-100">
                      Traza del método {metodo === 'tabular' ? 'tabular' : 'revisado'}
                    </h3>
                    <p className="text-sm text-slate-400  dark:text-gray-500">
                      {metodo === 'tabular'
                        ? 'Tableau de cada iteración. Azul = columna entrante, rojo = pivote, ámbar = fila saliente.'
                        : 'Base, B⁻¹, multiplicadores y prueba de la razón de cada iteración.'}
                    </p>
                  </div>
                  <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-600  dark:bg-blue-500/15 dark:text-blue-400">
                    Aritmética exacta (fracciones)
                  </span>
                </div>

                {metodo === 'tabular'
                  ? resultado.tablas.map((t, k) => {
                      // El motor repite la última tabla (sin pivotear) al detectar no acotamiento.
                      if (t.filaSaliente === -1) return null;
                      // La decisión tomada sobre esta tabla (entra/sale) viaja en la tabla siguiente.
                      const decision = resultado.tablas[k + 1] ?? null;
                      const noAcotado = decision?.filaSaliente === -1;
                      const esFinal = decision === null;
                       const factible = analizarFactibilidad(t).factible;
                       const optima = factible && esFinal && resultado.estado === 'optimo' && analizarOptimalidad(t, resultado.objetivo).optima;
                      const botonClase =
                        'rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-50 dark:border-gray-700 dark:hover:bg-gray-800';
                      const respuesta = (ok: boolean) => (
                        <span className={`font-semibold ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                          {ok ? 'SÍ' : 'NO'}
                        </span>
                      );
                      return (
                        <div key={t.iteracion} className="mt-6 space-y-2 first:mt-0">
                          <p className="text-sm font-semibold text-slate-600 dark:text-gray-300">
                            TABLA {t.iteracion}
                          </p>
                          <TablaTabular
                            t={t}
                            entra={decision?.columnaEntrante ?? null}
                            sale={decision && !noAcotado ? decision.filaSaliente : null}
                            algebraico={!esGranM || vistaAlgebraica}
                          />
                          {decision?.ratios ? (
                            <p className="text-xs text-slate-500 dark:text-gray-400">
                              Entra <Formula tex={t.variables[decision.columnaEntrante!]} /> · Razones:{' '}
                              {decision.ratios.map((r, idx) => (
                                <React.Fragment key={idx}>
                                  {ratioTexto(r)}
                                  {idx < decision.ratios!.length - 1 ? '  ·  ' : null}
                                </React.Fragment>
                              ))}
                              {noAcotado ? (
                                ' · Ninguna razón válida: no acotado'
                              ) : (
                                <>
                                  {' '}· Sale <Formula tex={t.basica[decision.filaSaliente!]} />
                                </>
                              )}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-gray-300">
                            <button type="button" onClick={() => setExplicacionModal({ tipo: 'factible', indice: k })} className={botonClase}>
                              ¿Es factible? {respuesta(factible)}
                            </button>
                            <button type="button" onClick={() => setExplicacionModal({ tipo: 'optima', indice: k })} className={botonClase}>
                              ¿Es óptima? {respuesta(optima)}
                            </button>
                            {decision ? (
                              <>
                                <button type="button" onClick={() => setExplicacionModal({ tipo: 'entra', indice: k })} className={botonClase}>
                                  Entra <Formula tex={t.variables[decision.columnaEntrante!]} />
                                </button>
                                <button type="button" onClick={() => setExplicacionModal({ tipo: 'sale', indice: k })} className={botonClase}>
                                  {noAcotado ? 'Sale: ninguna (no acotado)' : (
                                    <>
                                      Sale <Formula tex={t.basica[decision.filaSaliente!]} />
                                    </>
                                  )}
                                </button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      );
                    })
                  : resultado.revisado.map((it) => (
                      <div key={it.iteracion} className="mt-4 space-y-2 first:mt-0">
                         <IteracionRevisada it={it} objetivo={resultado.objetivo} algebraico={!esGranM || vistaAlgebraica} />
                      </div>
                    ))}

                {resultado.estado === 'optimo' ? (
                  <p
                    role="status"
                    className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700  dark:border-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-400"
                  >
                     Óptimo: no existe ninguna columna que mejore la función objetivo.{' '}
                     <Formula tex={`Z^* = ${resultado.valorObjetivo.tex}`} />
                  </p>
                ) : null}
              </div>

              <p className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500  dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400">
                Todos los cálculos del tableau se realizan con aritmética entera: cada celda muestra la fracción
                irreducible exacta, sin redondeos.
              </p>
            </>
          ) : null}
          {(() => {
            const esGranM = filas.some((r) => r.operador === 'GE' || r.operador === 'EQ');
            if (!esGranM) return null;
            return (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900/50 dark:bg-blue-950/20">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-gray-100">
                  Problema estandarizado (forma canónica con Gran M)
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-gray-400">
                   Restricciones ≤ suman holgura Sᵢ; restricciones ≥ restan exceso Eᵢ y suman artificial Aᵢ;
                   restricciones = suman artificial Aᵢ. Las artificiales llevan penalización ∓M en Z.
                </p>
                <div className="mt-2 space-y-1 text-sm text-slate-700 dark:text-gray-200">
                  <div>
                    <Formula
                      display
                      tex={`${objetivo === 'max' ? '\\max' : '\\min'} Z = ${texCombinacion(coefsObj)}${filas
                        .map((r, i) => {
                          if (r.operador === 'LE') return '';
                           return ` ${objetivo === 'max' ? '-' : '+'} M A_{${i + 1}}`;
                        })
                        .join('')}`}
                    />
                  </div>
                  {filas.map((r, i) => {
                    const coefStr = texCombinacion(r.coeficientes);
                    if (r.operador === 'LE') {
                      return (
                        <div key={i}>
                           <Formula display tex={`${coefStr} + S_{${i + 1}} = ${texCoeficiente(r.b)}`} />
                        </div>
                      );
                    }
                    if (r.operador === 'GE') {
                      return (
                        <div key={i}>
                           <Formula display tex={`${coefStr} - E_{${i + 1}} + A_{${i + 1}} = ${texCoeficiente(r.b)}`} />
                        </div>
                      );
                    }
                    return (
                      <div key={i}>
                         <Formula display tex={`${coefStr} + A_{${i + 1}} = ${texCoeficiente(r.b)}`} />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          {(() => {
            const esMax = objetivo === 'max';
            const todasLE = filas.length > 0 && filas.every((f) => f.operador === 'LE');
            if (!esMax || !todasLE) return null;
            const m = filas.length;
             const holguras = Array.from({ length: m }, (_, i) => `S_{${i + 1}}`);
            return (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900/50 dark:bg-blue-950/20">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-gray-100">
                  Problema estandarizado (forma canónica)
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-gray-400">
                  Al convertir restricciones ≤ con b ≥ 0 se suman variables de holgura{' '}
                   <Formula tex={holguras.join(', ')} /> con coeficiente 0 en Z.
                </p>
                <div className="mt-2 space-y-1 text-sm text-slate-700 dark:text-gray-200">
                  <div>
                    <Formula
                      display
                      tex={`\\max Z = ${coefsObj
                         .map((c, j) => `${texCoeficiente(c)}X_{${j + 1}}`)
                        .join(' + ')} + ${holguras
                        .map((h) => `0${h}`)
                        .join(' + ')}`}
                    />
                  </div>
                  {filas.map((r, i) => (
                    <div key={i} className="mt-1">
                      <Formula
                        display
                        tex={`${r.coeficientes
                           .map((c, j) => `${texCoeficiente(c)}X_{${j + 1}}`)
                          .join(' + ')} + ${holguras
                          .map((h, k) => (k === i ? h : `0${h}`))
                           .join(' + ')} = ${texCoeficiente(r.b)}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

        </section>
      </div>

      {explicacionModal && resultado?.tablas[explicacionModal.indice] ? (() => {
        const k = explicacionModal.indice;
        const t = resultado.tablas[k];
        const decision = resultado.tablas[k + 1] ?? null;
        const titulos: Record<TipoExplicacion, string> = {
          factible: '¿Es factible?',
          optima: '¿Es óptima?',
          entra: '¿Por qué entra esta variable?',
          sale: '¿Por qué sale esta variable?',
        };
        let contenido: React.ReactNode = null;
        if (explicacionModal.tipo === 'factible') contenido = <ExplicacionFactible t={t}
          infactibilidadCertificada={decision === null && resultado.estado === 'infactible'} />;
        else if (explicacionModal.tipo === 'optima')
          contenido = <ExplicacionOptima t={t} objetivo={resultado.objetivo} criterioEntrante={resultado.criterioEntrante}
            algebraico={!esGranM || vistaAlgebraica}
            mejor={decision?.columnaEntrante ?? null} noAcotado={decision?.filaSaliente === -1}
            certificado={decision === null && resultado.estado === 'optimo'} />;
        else if (decision && explicacionModal.tipo === 'entra')
          contenido = <ExplicacionEntra t={t} decision={decision} objetivo={resultado.objetivo}
            criterioEntrante={resultado.criterioEntrante} algebraico={!esGranM || vistaAlgebraica} />;
        else if (decision) contenido = <ExplicacionSale t={t} decision={decision} />;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
            onClick={() => setExplicacionModal(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="explicacion-titulo"
              onClick={(e) => e.stopPropagation()}
              className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900"
            >
              <div className="flex items-start justify-between border-b border-slate-200 p-5 dark:border-gray-700">
                <div>
                  <h3 id="explicacion-titulo" className="text-lg font-semibold text-slate-800 dark:text-gray-100">
                    {titulos[explicacionModal.tipo]}
                  </h3>
                  <p className="mt-1 text-sm text-slate-500 dark:text-gray-400">TABLA {t.iteracion}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setExplicacionModal(null)}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                  aria-label="Cerrar"
                >
                  <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5">
                    <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                  </svg>
                </button>
              </div>
              <div className="p-5">{contenido}</div>
              <div className="flex justify-end border-t border-slate-200 p-4 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setExplicacionModal(null)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })() : null}

      {modalProblema ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900">
            <div className="flex flex-col-reverse gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5 dark:border-gray-700">
              <div>
                <h3 className="text-lg font-semibold text-slate-800 dark:text-gray-100">{modalProblema.nombre}</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-gray-400">{modalProblema.descripcion}</p>
                {requiereGranM(modalProblema) ? (
                  <span className="mt-2 inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                    Requiere Gran M · tiene restricciones ≥ o =
                  </span>
                ) : (
                  <span className="mt-2 inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                    Simplex o Gran M · solo restricciones ≤
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const idx = PROBLEMAS_TIPICOS.findIndex((p) => p.id === modalProblema.id);
                    const prev = PROBLEMAS_TIPICOS[(idx - 1 + PROBLEMAS_TIPICOS.length) % PROBLEMAS_TIPICOS.length];
                    setModalProblema(prev);
                  }}
                  className="rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
                  aria-label="Problema anterior"
                >
                  ←
                </button>
                <span className="text-xs text-slate-400 dark:text-gray-500">
                  {PROBLEMAS_TIPICOS.findIndex((p) => p.id === modalProblema.id) + 1}/{PROBLEMAS_TIPICOS.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const idx = PROBLEMAS_TIPICOS.findIndex((p) => p.id === modalProblema.id);
                    const next = PROBLEMAS_TIPICOS[(idx + 1) % PROBLEMAS_TIPICOS.length];
                    setModalProblema(next);
                  }}
                  className="rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
                  aria-label="Problema siguiente"
                >
                  →
                </button>
                <button
                  type="button"
                  onClick={() => setModalProblema(null)}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                  aria-label="Cerrar"
                >
                  <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5">
                    <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <h4 className="mb-2 text-sm font-semibold text-slate-700 dark:text-gray-200">Modelo</h4>
                <div className="rounded-md bg-slate-50 p-3 dark:bg-gray-800">
                  <Formula display tex={`\\${modalProblema.objetivo} Z = ${texCombinacion(modalProblema.coeficientesObjetivo)}`} />
                  <div className="mt-2 space-y-1">
                    {modalProblema.restricciones.map((r, i) => (
                      <div key={i}>
                        <Formula display tex={`${texCombinacion(r.coeficientes)} ${TEX_OPERADOR[r.operador]} ${texCoeficiente(r.b)}`} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <h4 className="mb-2 text-sm font-semibold text-slate-700 dark:text-gray-200">Contexto del problema</h4>
                <div className="rounded-md sm:max-h-80 sm:overflow-y-auto border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
                  <p className="whitespace-pre-line">{modalProblema.contexto}</p>
                </div>
              </div>
            </div>
            <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-900">
              {!esGranM && requiereGranM(modalProblema) ? (
                <p className="mr-auto basis-full text-xs text-amber-700 sm:basis-auto dark:text-amber-300">
                  El Simplex estándar solo resuelve restricciones ≤: este problema se abrirá en Gran M.
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => setModalProblema(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!esGranM && requiereGranM(modalProblema)) {
                    abrirEnGranM(modalProblema);
                  } else {
                    aplicarProblemaTipico(modalProblema);
                  }
                  setModalProblema(null);
                }}
                className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
              >
                {!esGranM && requiereGranM(modalProblema) ? 'Abrir en Gran M y auto-rellenar' : 'Auto-rellenar en el formulario'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
