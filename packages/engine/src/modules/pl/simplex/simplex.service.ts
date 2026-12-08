import { z } from 'zod';
import { proceso, type ProcesoCalculo } from '../../procesos';
import { Frac } from './fraction';
import {
  calcularSimplexCore,
  type CriterioEntrante,
  type ObjetivoSimplex,
  type EstadoSimplex,
  type TerminoM,
  type IteracionTabular,
  type IteracionRevisada,
  type RazonSimplex,
  type RazonRevisado,
} from './simplex';
import { analizarSensibilidad, type ResultadoSensibilidad, type Rango } from './sensibilidad';
import { analizarOptimosMultiples } from './optimosMultiples';
import { entradaExacta } from './entradaExacta';

export interface OptimosMultiplesDTO {
  hay: boolean;
  /** Variables no básicas con costo reducido 0 que llevan a otra solución óptima. */
  variables: string[];
  /** Variables de decisión de otro vértice óptimo. */
  alternativa: FraccionJSON[] | null;
  /** Dirección de un rayo de soluciones óptimas (conjunto óptimo no acotado). */
  rayo: FraccionJSON[] | null;
}

export interface RangoDTO {
  /** null = −∞ */
  min: FraccionJSON | null;
  /** null = +∞ */
  max: FraccionJSON | null;
}

export interface RestriccionSensibilidadDTO {
  indice: number;
  tipo: 'LE' | 'GE' | 'EQ';
  b: FraccionJSON;
  lhs: FraccionJSON;
  holgura: FraccionJSON;
  activa: boolean;
  precioSombra: FraccionJSON;
  rangoB: RangoDTO;
}

export interface VariableSensibilidadDTO {
  indice: number;
  variable: string;
  c: FraccionJSON;
  valor: FraccionJSON;
  basica: boolean;
  costoReducido: FraccionJSON;
  rangoC: RangoDTO;
}

export interface SensibilidadDTO {
  restricciones: RestriccionSensibilidadDTO[];
  variables: VariableSensibilidadDTO[];
  degenerada: boolean;
}

function rangoDTO(r: Rango): RangoDTO {
  return { min: r.min ? ff(r.min) : null, max: r.max ? ff(r.max) : null };
}

function sensibilidadDTO(s: ResultadoSensibilidad): SensibilidadDTO {
  return {
    restricciones: s.restricciones.map((r) => ({
      indice: r.indice,
      tipo: r.tipo,
      b: ff(r.b),
      lhs: ff(r.lhs),
      holgura: ff(r.holgura),
      activa: r.activa,
      precioSombra: ff(r.precioSombra),
      rangoB: rangoDTO(r.rangoB),
    })),
    variables: s.variables.map((v) => ({
      indice: v.indice,
      variable: v.variable,
      c: ff(v.c),
      valor: ff(v.valor),
      basica: v.basica,
      costoReducido: ff(v.costoReducido),
      rangoC: rangoDTO(v.rangoC),
    })),
    degenerada: s.degenerada,
  };
}

export const SimplexInputSchema = z
  .object({
    metodo: z.enum(['tabular', 'revisado']).default('tabular'),
    objetivo: z.enum(['max', 'min']).default('max'),
    criterioEntrante: z.enum(['dantzig', 'bland']).optional(),
    funcionObjetivo: z
      .array(entradaExacta)
      .min(1, { message: 'La función objetivo requiere al menos una variable.' }),
    restricciones: z
      .array(
        z.object({
          coeficientes: z.array(
            entradaExacta
          ),
          tipo: z.enum(['LE', 'GE', 'EQ']).default('LE'),
          b: entradaExacta,
        })
      )
      .min(1, { message: 'Se requiere al menos una restricción.' }),
  })
  .superRefine((data, ctx) => {
    const n = data.funcionObjetivo.length;
    data.restricciones.forEach((r, i) => {
      if (r.coeficientes.length !== n) {
        ctx.addIssue({
          code: 'custom',
          path: ['restricciones', i, 'coeficientes'],
          message: `La restricción ${i + 1} debe tener ${n} coeficientes (uno por variable).`,
        });
      }
      if (r.b instanceof Frac && r.b.esNegativo) {
        ctx.addIssue({
          code: 'custom',
          path: ['restricciones', i, 'b'],
          message: `El término independiente b de la restricción ${i + 1} debe ser ≥ 0.`,
        });
      }
      // permitir GE/EQ con Gran M
    });
  });

export type SimplexInput = z.input<typeof SimplexInputSchema>;

/** Fracción exacta serializable como JSON (BigInt -> string). */
export interface FraccionJSON {
  num: string;
  den: string;
  tex: string;
  dec: string;
}

export interface RazonDTO {
  fila: number;
  variable: string;
  numerador: FraccionJSON;
  denominador: FraccionJSON;
  razon: FraccionJSON | null;
  descartada: boolean;
}

export interface TerminoMDTO {
  a: FraccionJSON;
  b: FraccionJSON;
  /** Evaluación exacta para la vista numérica, con M = 1000. */
  texNumerico: string;
}

export interface TablaTabularDTO {
  iteracion: number;
  variables: string[];
  basica: string[];
  filas: FraccionJSON[][];
  rhs: FraccionJSON[];
  reducidos: FraccionJSON[];
  z: FraccionJSON;
  /** Gran M: a + b·M exactos para Z_j - C_j y Z (null sin artificiales). */
  reducidosM: TerminoMDTO[] | null;
  zM: TerminoMDTO | null;
  columnaEntrante: number | null;
  filaSaliente: number | null;
  pivote: FraccionJSON | null;
  ratios: RazonDTO[] | null;
}

export interface CostoReducidoDTO {
  variable: string;
  cj: FraccionJSON;
  cr: FraccionJSON;
  cjM: TerminoMDTO;
  crM: TerminoMDTO;
  aj: FraccionJSON[];
}

export interface RazonRevisadoDTO {
  fila: number;
  variable: string;
  valorBase: FraccionJSON;
  d: FraccionJSON;
  razon: FraccionJSON | null;
  descartada: boolean;
}

export interface IteracionRevisadaDTO {
  iteracion: number;
  basica: string[];
  B: FraccionJSON[][];
  BInv: FraccionJSON[][];
  cB: FraccionJSON[];
  y: FraccionJSON[];
  cBM: TerminoMDTO[];
  yM: TerminoMDTO[];
  bi: FraccionJSON[];
  costosReducidos: CostoReducidoDTO[];
  columnaEntrante: number | null;
  variableEntrante: string | null;
  d: FraccionJSON[];
  ratios: RazonRevisadoDTO[] | null;
  filaSaliente: number | null;
  variableSaliente: string | null;
  z: FraccionJSON;
  zM: TerminoMDTO;
}

export interface SimplexResultado {
  metodo: 'tabular' | 'revisado';
  objetivo: ObjetivoSimplex;
  criterioEntrante: CriterioEntrante;
  n: number;
  m: number;
  estado: EstadoSimplex;
  /** Precios sombra y rangos; null si el problema no tiene óptimo finito. */
  sensibilidad: SensibilidadDTO | null;
  /** Soluciones óptimas alternativas; null si el problema no tiene óptimo finito. */
  optimosMultiples: OptimosMultiplesDTO | null;
  variables: string[];
  basicaFinal: string[];
  solucion: FraccionJSON[];
  holguras: FraccionJSON[];
  valorObjetivo: FraccionJSON;
  tablas: TablaTabularDTO[];
  revisado: IteracionRevisadaDTO[];
  procesos: ProcesoCalculo[];
}

function ff(f: Frac): FraccionJSON {
  return { num: f.num.toString(), den: f.den.toString(), tex: f.toTex(), dec: f.toDec() };
}

const M_VISTA_NUMERICA = Frac.deDecimal(1000);

const mm = (f: TerminoM): TerminoMDTO => ({
  a: ff(f.a),
  b: ff(f.b),
  texNumerico: f.a.add(f.b.mul(M_VISTA_NUMERICA)).toTex(),
});

function texM(f: TerminoMDTO): string {
  if (f.b.num === '0') return f.a.tex;
  const parteM = f.b.den === '1' && f.b.num === '1' ? 'M'
    : f.b.den === '1' && f.b.num === '-1' ? '-M' : `${f.b.tex}M`;
  return f.a.num === '0' ? parteM : `${f.a.tex}${parteM.startsWith('-') ? '' : '+'}${parteM}`;
}

function razonDTO(r: RazonSimplex): RazonDTO {
  return {
    fila: r.fila,
    variable: r.variable,
    numerador: ff(r.numerador),
    denominador: ff(r.denominador),
    razon: r.razon ? ff(r.razon) : null,
    descartada: r.descartada,
  };
}

function razonRevisadoDTO(r: RazonRevisado): RazonRevisadoDTO {
  return {
    fila: r.fila,
    variable: r.variable,
    valorBase: ff(r.valorBase),
    d: ff(r.d),
    razon: r.razon ? ff(r.razon) : null,
    descartada: r.descartada,
  };
}

function matrizDTO(M: Frac[][]): FraccionJSON[][] {
  return M.map((fil) => fil.map(ff));
}

function tablaDTO(t: IteracionTabular): TablaTabularDTO {
  return {
    iteracion: t.iteracion,
    variables: [...t.variables],
    basica: [...t.basica],
    filas: matrizDTO(t.filas),
    rhs: t.rhs.map(ff),
    reducidos: t.reducidos.map(ff),
    z: ff(t.z),
    reducidosM: t.reducidosM ? t.reducidosM.map(mm) : null,
    zM: t.zM ? mm(t.zM) : null,
    columnaEntrante: t.columnaEntrante,
    filaSaliente: t.filaSaliente,
    pivote: t.pivote ? ff(t.pivote) : null,
    ratios: t.ratios ? t.ratios.map(razonDTO) : null,
  };
}

function revisadoDTO(it: IteracionRevisada): IteracionRevisadaDTO {
  return {
    iteracion: it.iteracion,
    basica: [...it.basica],
    B: matrizDTO(it.B),
    BInv: matrizDTO(it.BInv),
    cB: it.cB.map(ff),
    y: it.y.map(ff),
    cBM: it.cBM.map(mm),
    yM: it.yM.map(mm),
    bi: it.bi.map(ff),
    costosReducidos: it.costosReducidos.map((cr) => ({
      variable: cr.variable,
      cj: ff(cr.cj),
      cr: ff(cr.cr),
      cjM: mm(cr.cjM),
      crM: mm(cr.crM),
      aj: cr.aj.map(ff),
    })),
    columnaEntrante: it.columnaEntrante,
    variableEntrante: it.variableEntrante,
    d: it.d.map(ff),
    ratios: it.ratios ? it.ratios.map(razonRevisadoDTO) : null,
    filaSaliente: it.filaSaliente,
    variableSaliente: it.variableSaliente,
    z: ff(it.z),
    zM: mm(it.zM),
  };
}

function celda(f: FraccionJSON, destacar: boolean): string {
  return destacar ? `\\htmlClass{math-pivote}{${f.tex}}` : f.tex;
}

function textoTableau(t: TablaTabularDTO): string {
  const cols = t.variables.length;
  const encabezado = [
    '',
    ...t.variables.map((v, j) =>
      t.columnaEntrante === j ? `\\htmlClass{math-entrante}{${v}}` : v
    ),
    'b',
  ];
  const lineas: string[] = [encabezado.join(' & ')];
  t.filas.forEach((fila, i) => {
    const celdas = fila.map((f, j) => celda(f, i === t.filaSaliente && j === t.columnaEntrante));
    lineas.push(`${t.basica[i]} & ${celdas.join(' & ')} & ${t.rhs[i].tex}`);
  });
  const reducida = (t.reducidosM?.map(texM) ?? t.reducidos.map(f => f.tex)).join(' & ');
  lineas.push(`Z_j - C_j & ${reducida} & ${t.zM ? texM(t.zM) : t.z.tex}`);
  return `\\text{Tableau}_{${t.iteracion}} = \\begin{array}{c|${'c'.repeat(cols)}|c} ${lineas.join(
    ' \\\\ \\hline '
  )} \\end{array}`;
}

function textoRatios(ratios: RazonDTO[]): string {
  return ratios
    .map((r) => {
      if (r.descartada) {
        const motivo = r.denominador.tex.startsWith('-')
          ? `${r.variable}: \\text{den. negativo}\\to\\text{descarta}`
          : `${r.variable}: \\text{den. cero}\\to\\text{descarta}`;
        return motivo;
      }
      return `${r.numerador.tex}/${r.denominador.tex}=${r.razon!.tex}`;
    })
    .join(',\\;\\;');
}

function matTex(M: FraccionJSON[][]): string {
  const filas = M.map((fil) => fil.map((f) => f.tex).join(' & '));
  return `\\begin{bmatrix} ${filas.join(' \\\\ ')} \\end{bmatrix}`;
}

function vecTex(v: FraccionJSON[]): string {
  return `\\begin{bmatrix} ${v.map((f) => f.tex).join(' \\\\ ')} \\end{bmatrix}`;
}

function procsEstadizacion(n: number, tipos: ('LE' | 'GE' | 'EQ')[], objetivo: ObjetivoSimplex): ProcesoCalculo[] {
  const m = tipos.length;
  const artificiales = tipos.flatMap((t, i) => t === 'LE' ? [] : [`A_{${i + 1}}`]);
  const lineas = tipos.map((t, i) => {
    const k = i + 1;
    const extra = t === 'LE' ? `+S_{${k}}` : t === 'GE' ? `-E_{${k}}+A_{${k}}` : `+A_{${k}}`;
    return `\\sum_{j=1}^{n} a_{${k}j}\\,x_j ${extra} = b_{${k}}`;
  });
  return [
    proceso({
      id: `simplex-estandarizacion-${n}-${m}`,
      titulo: 'Estandarización',
      simbolo: artificiales.length ? 'M' : 'S_i',
      formula: `\\begin{gathered}${lineas.join('\\\\ ')}\\end{gathered}`,
      sustitucion: artificiales.length
        ? `\\text{Objetivo penalizado: } c^Tx ${objetivo === 'max' ? '-' : '+'} M(${artificiales.join('+')}).`
        : '\\text{Se suma una holgura a cada restricción.}',
      resultado: `\\text{Base inicial: } ${tipos.map((t, i) => `${t === 'LE' ? 'S' : 'R'}_{${i + 1}}`).join(', ')}.`,
      tipoResultado: 'texto',
    }),
  ];
}

export function calcularSimplex(input: SimplexInput): SimplexResultado {
  const validado = SimplexInputSchema.parse(input);
  const n = validado.funcionObjetivo.length;
  const m = validado.restricciones.length;
  const A = validado.restricciones.map((r) => r.coeficientes);
  const b = validado.restricciones.map((r) => r.b);

  const core = calcularSimplexCore(
    validado.funcionObjetivo,
    A,
    b,
    validado.objetivo as ObjetivoSimplex,
    validado.metodo,
    validado.restricciones.map((r) => r.tipo),
    validado.criterioEntrante
  );

  const tablas = core.tablas.map(tablaDTO);
  const revisado = core.revisado.map(revisadoDTO);

  const procesos = procsEstadizacion(n, validado.restricciones.map(r => r.tipo), validado.objetivo);
  const esTabular = validado.metodo === 'tabular';
  const extremoNegativo = esTabular ? validado.objetivo === 'max' : validado.objetivo === 'min';
  const motivoEntrada = core.criterioEntrante === 'bland'
    ? '\\text{Bland: menor índice entre las variables elegibles}'
    : `\\text{Dantzig: valor más ${extremoNegativo ? 'negativo' : 'positivo'} de } ${esTabular ? 'Z_j - C_j' : 'C_j - Z_j'}`;

  if (esTabular) {
    tablas.forEach((t) => {
      const entrante = t.variables[t.columnaEntrante!] ? t.variables[t.columnaEntrante!] : null;
      procesos.push(
        proceso({
          id: `simplex-tabular-${t.iteracion}`,
          titulo: `Tableau — Iteración ${t.iteracion}`,
          simbolo: `T_{${t.iteracion}}`,
          formula: textoTableau(t),
          sustitucion: t.ratios
            ? `\\text{Entra } ${entrante ?? '\\text{—}'}\\; (${motivoEntrada}). \\text{Razones: } ${textoRatios(t.ratios)}`
            : `\\text{Tableau inicial (sin pivoteo).}`,
          resultado:
            t.iteracion === tablas.length - 1 && core.estado === 'optimo'
              ? `\\text{Óptimo encontrado: } Z^* = ${t.z.tex}.`
              : `Z = ${t.zM ? texM(t.zM) : t.z.tex}.`,
          tipoResultado: 'texto',
        })
      );
    });
  } else {
    revisado.forEach((it) => {
      const yTex = `\\begin{bmatrix} ${it.cBM.map(texM).join(' & ')} \\end{bmatrix} \\cdot ${matTex(
      it.BInv
    )} = \\begin{bmatrix} ${it.yM.map(texM).join(' & ')} \\end{bmatrix}`;
      const cr = it.costosReducidos
        .filter((c) => !it.basica.includes(c.variable))
        .map((c) => `${c.variable}: ${texM(c.crM)}`)
        .join(',\\;\\;');
      const ratios = it.ratios
        ? textoRatios(
            it.ratios.map((r) => ({
              fila: r.fila,
              variable: r.variable,
              numerador: r.valorBase,
              denominador: r.d,
              razon: r.razon,
              descartada: r.descartada,
            }))
          )
        : '';
      procesos.push(
        proceso({
          id: `simplex-revisado-${it.iteracion}`,
          titulo: `Revisado — Iteración ${it.iteracion}`,
          simbolo: 'B^{-1}',
          formula: `y^T = c_B B^{-1} = ${yTex}`,
          sustitucion: `\\bar{c}_j = c_j - y^T A_j:\\; ${cr}.`,
          resultado: [
            it.columnaEntrante !== null
              ? `\\text{Entra } ${it.variableEntrante}\\; (${motivoEntrada});\\; d = B^{-1}A_e = ${vecTex(it.d)}.\\; ${ratios}.\\; \\text{Sale } ${it.variableSaliente ?? '\\text{ninguna}'}.`
              : '',
            it.iteracion === revisado.length - 1 && core.estado === 'optimo'
              ? `\\text{Óptimo (sin costos reducidos que mejorar): } Z^* = ${it.z.tex}.`
              : it.columnaEntrante === null
                ? `\\text{Base inicial: } Z = ${texM(it.zM)}.`
                : `Z = ${texM(it.zM)}.`,
          ].filter(Boolean).join('\\; '),
          tipoResultado: 'texto',
        })
      );
    });
  }

  if (core.estado === 'no-acotado') {
    procesos.push(
      proceso({
        id: 'simplex-no-acotado',
        titulo: 'Problema no acotado',
        simbolo: '\\infty',
        formula: `\\text{Sin razones válidas: todos los } a_{ie} \\le 0 \\Rightarrow Z \\to \\infty.`,
        sustitucion: '\\text{La columna entrante no tiene denominadores positivos.}',
        resultado: '\\text{El problema no está acotado.}',
        tipoResultado: 'texto',
      })
    );
  }

  if (core.estado === 'infactible') {
    procesos.push(
      proceso({
        id: 'simplex-infactible',
        titulo: 'Problema infactible',
        simbolo: '\\emptyset',
        formula: `\\text{Óptimo con una artificial } A_i > 0 \\text{ en la base.}`,
        sustitucion: `\\text{Base final: } ${core.basicaFinal.join(', ')}.`,
        resultado: '\\text{Ninguna solución cumple todas las restricciones: el problema es infactible.}',
        tipoResultado: 'texto',
      })
    );
  }

  if (core.estado === 'limite-iteraciones') {
    procesos.push(proceso({
      id: 'simplex-limite-iteraciones',
      titulo: 'Límite de iteraciones',
      simbolo: '',
      formula: '\\text{Se alcanzó el límite de pivotes.}',
      sustitucion: `\\text{Última base: } ${core.basicaFinal.join(', ')}.`,
      resultado: '\\text{Resultado inconcluso: no se certificó un óptimo.}',
      tipoResultado: 'texto',
    }));
  }

  // Análisis de sensibilidad: solo tiene sentido con un óptimo finito y factible.
  let sensibilidad: SensibilidadDTO | null = null;
  if (core.estado === 'optimo') {
    const tipos = validado.restricciones.map((r) => r.tipo);
    const sens = analizarSensibilidad(validado.funcionObjetivo, A, b, validado.objetivo as ObjetivoSimplex, tipos, core.basicaFinal);
    sensibilidad = sensibilidadDTO(sens);
    const ys = sens.restricciones.map((r) => r.precioSombra.toTex()).join(',\\; ');
    procesos.push(
      proceso({
        id: 'simplex-precios-sombra',
        titulo: 'Precios sombra (análisis de sensibilidad)',
        simbolo: 'y^{T}',
        formula: 'y^{T} = c_B\\, B^{-1}, \\qquad y_i = \\frac{\\Delta Z^{*}}{\\Delta b_i}',
        sustitucion: `\\text{Con la base óptima } \\{${core.basicaFinal.join(', ')}\\}:\\; y^{T} = (${ys}).`,
        resultado:
          '\\text{Cada } y_i \\text{ indica cuánto cambia } Z^{*} \\text{ por unidad adicional de } b_i, ' +
          '\\text{ mientras } b_i \\text{ permanezca en su rango de factibilidad.}',
        tipoResultado: 'texto',
      })
    );
  }

  // Óptimos múltiples: variable no básica con costo reducido 0 en el óptimo.
  let optimosMultiples: OptimosMultiplesDTO | null = null;
  if (core.estado === 'optimo') {
    const tipos = validado.restricciones.map((r) => r.tipo);
    const om = analizarOptimosMultiples(validado.funcionObjetivo, A, b, validado.objetivo as ObjetivoSimplex, tipos, core.basicaFinal);
    optimosMultiples = {
      hay: om.hay,
      variables: om.variables,
      alternativa: om.alternativa ? om.alternativa.map(ff) : null,
      rayo: om.rayo ? om.rayo.map(ff) : null,
    };
    if (om.hay) {
      const otra = om.alternativa
        ? `\\text{Otra solución óptima: } x = (${om.alternativa.map((f) => f.toTex()).join(',\\; ')}) \\text{ con el mismo } Z^{*} = ${core.valorObjetivo.toTex()}.`
        : `\\text{El conjunto óptimo no está acotado: } x^{*} + t\\,d \\text{ es óptima para todo } t \\ge 0,\\; d = (${om.rayo!.map((f) => f.toTex()).join(',\\; ')}).`;
      procesos.push(
        proceso({
          id: 'simplex-optimos-multiples',
          titulo: 'Óptimos múltiples',
          simbolo: '\\bar c_j = 0',
          formula: `\\text{Variable(s) no básica(s) con costo reducido 0: } ${om.variables.join(', ')}.`,
          sustitucion: otra,
          resultado: '\\text{El problema tiene infinitas soluciones óptimas con el mismo valor de } Z^{*}.',
          tipoResultado: 'texto',
        })
      );
    }
  }

  return {
    metodo: validado.metodo,
    objetivo: validado.objetivo as ObjetivoSimplex,
    criterioEntrante: core.criterioEntrante,
    n,
    m,
    estado: core.estado,
    sensibilidad,
    optimosMultiples,
    variables: core.variables.slice(0, n),
    basicaFinal: core.basicaFinal,
    solucion: core.solucion.map(ff),
    holguras: core.holguras.map(ff),
    valorObjetivo: ff(core.valorObjetivo),
    tablas,
    revisado,
    procesos,
  };
}
