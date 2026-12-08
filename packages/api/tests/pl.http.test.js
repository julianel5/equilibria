const { once } = require('node:events');
const app = require('../dist/index').default;

let server;
let base;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api/pl`;
});

afterAll(async () => {
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeIdleConnections?.();
  });
});

async function post(ruta, payload) {
  const res = await fetch(`${base}/${ruta}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

// Simplex, Gran M y Sensibilidad envían el mismo contrato a /api/pl/simplex.
describe('POST /api/pl/simplex', () => {
  const problema = {
    metodo: 'tabular', objetivo: 'max', funcionObjetivo: ['1/3', '-3.5'],
    restricciones: [
      { coeficientes: ['1', '0'], tipo: 'LE', b: '9007199254740993' },
      { coeficientes: ['0', '1'], tipo: 'LE', b: '10' },
    ],
  };

  test.each(['tabular', 'revisado'])('Simplex %s acepta strings sin perder precisión', async (metodo) => {
    const { status, body } = await post('simplex', { ...problema, metodo });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, data: {
      estado: 'optimo', solucion: [{ num: '9007199254740993', den: '1' }, { num: '0', den: '1' }],
      valorObjetivo: { num: '3002399751580331', den: '1' },
      sensibilidad: { restricciones: [
        { b: { num: '9007199254740993', den: '1' }, precioSombra: { num: '1', den: '3' } },
        { b: { num: '10', den: '1' } },
      ] },
    } });
  });

  test('Gran M acepta el payload de la interfaz y usa una variable artificial', async () => {
    const { status, body } = await post('simplex', {
      metodo: 'tabular', objetivo: 'min', funcionObjetivo: ['10'],
      restricciones: [{ coeficientes: ['1/3'], tipo: 'GE', b: '0.5' }],
    });
    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      estado: 'optimo', solucion: [{ num: '3', den: '2' }], valorObjetivo: { num: '15', den: '1' },
    });
    expect(body.data.tablas[0].zM.b.num).not.toBe('0');
  });

  test.each([
    ['tabular', 'max', 'LE', ['1', '3'], '12', ['0', '4']],
    ['tabular', 'min', 'LE', ['-1', '-3'], '-12', ['0', '4']],
    ['tabular', 'max', 'EQ', ['3000000', '4'], '12000000', ['4', '0']],
    ['tabular', 'min', 'EQ', ['-3000000', '4'], '-12000000', ['4', '0']],
    ['revisado', 'max', 'EQ', ['3000000', '4'], '12000000', ['4', '0']],
    ['revisado', 'min', 'EQ', ['-3000000', '4'], '-12000000', ['4', '0']],
  ])('%s %s con %s: el criterio cambia la primera columna pero conserva el óptimo', async (metodo, objetivo, tipo, funcionObjetivo, z, x) => {
    const payload = {
      metodo, objetivo, funcionObjetivo,
      restricciones: [{ tipo, coeficientes: tipo === 'EQ' ? ['1', '2'] : ['1', '1'], b: '4' }],
    };
    for (const [criterioEntrante, columna] of [['dantzig', 1], ['bland', 0]]) {
      // Omitir Dantzig comprueba el valor predeterminado de ambos módulos.
      const entrada = criterioEntrante === 'dantzig' ? payload : { ...payload, criterioEntrante };
      const { status, body } = await post('simplex', entrada);
      expect(status).toBe(200);
      const { data } = body;
      expect(data).toMatchObject({ criterioEntrante, estado: 'optimo', valorObjetivo: { num: z, den: '1' } });
      expect(data.solucion.map((v) => v.tex)).toEqual(x);
      const traza = metodo === 'tabular' ? data.tablas : data.revisado;
      expect(traza[1].columnaEntrante).toBe(columna);
    }
  });

  test('Dantzig compara la constante cuando empatan los coeficientes de M', async () => {
    const { status, body } = await post('simplex', {
      funcionObjetivo: ['1', '3'], restricciones: [{ tipo: 'EQ', coeficientes: ['1', '1'], b: '4' }],
    });
    expect(status).toBe(200);
    expect(body.data.tablas[1].columnaEntrante).toBe(1);
    expect(body.data.valorObjetivo.tex).toBe('12');
  });

  test.each(['tabular', 'revisado'])('Gran M %s muestra artificiales A y evalúa M = 1000 sin redondear', async (metodo) => {
    const { status, body } = await post('simplex', {
      metodo, funcionObjetivo: ['6'],
      restricciones: [{ tipo: 'EQ', coeficientes: ['2'], b: '1/3' }],
    });
    expect(status).toBe(200);
    const { data } = body;
    const inicial = metodo === 'tabular' ? data.tablas[0] : data.revisado[0];
    expect(inicial.basica).toEqual(['A_{1}']);
    expect(inicial.zM.texNumerico).toBe('-\\frac{1000}{3}');
    if (metodo === 'tabular') {
      expect(inicial.reducidosM[0]).toMatchObject({ a: { num: '-6' }, b: { num: '-2' }, texNumerico: '-2006' });
    } else {
      expect(inicial.costosReducidos[0].crM.texNumerico).toBe('2006');
      expect(inicial.cBM[0].texNumerico).toBe('-1000');
    }
  });

  test('Bland permite una mejora acotada de la parte real antes de sacar una artificial', async () => {
    const { status, body } = await post('simplex', {
      criterioEntrante: 'bland', funcionObjetivo: ['1', '-1'],
      restricciones: [
        { tipo: 'LE', coeficientes: ['1', '0'], b: '2' },
        { tipo: 'EQ', coeficientes: ['0', '1'], b: '1' },
      ],
    });
    expect(status).toBe(200);
    expect(body.data.estado).toBe('optimo');
    expect(body.data.tablas.slice(1).map((t) => t.columnaEntrante)).toEqual([0, 1]);
  });

  test.each(['', '  ', '1/0', 'abc', '1.2.3'])('rechaza %j con HTTP 400 y la ruta del error', async (b) => {
    const { status, body } = await post('simplex', {
      ...problema, restricciones: [{ ...problema.restricciones[0], b }],
    });
    expect(status).toBe(400);
    expect(body.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'restricciones.0.b' }),
    ]));
  });
});

describe('Contratos numéricos de los demás endpoints PL', () => {
  test.each([
    ['dual', {
      objetivo: 'min', funcionObjetivo: ['1/3'],
      restricciones: [{ coeficientes: ['1'], tipo: 'GE', b: '1/3' }],
    }, { estado: 'optimo', valorObjetivo: { num: '1', den: '9' } }],
    ['grafico', {
      funcionObjetivo: { tipo: 'MAX', c1: '1/3', c2: '-3.5' },
      restricciones: [{ id: 'r1', x1: '1/3', x2: 0, operador: '<=', rhs: '1/3' }],
    }, { valorZ: 1 / 3, verticeOptimo: { x1: 1, x2: 0 } }],
    ['lemke', { tipo: 'lcp', M: [['1/3']], q: ['-1/3'] }, { estado: 'solucion' }],
    ['lemke', { tipo: 'qp', Q: [['1/3']], c: ['-1/3'], A: [['1']], b: ['1/3'] }, { estado: 'solucion' }],
    ['transporte', { costos: [['1/3']], oferta: ['1'], demanda: [1] }, {
      estado: 'optimo', valorObjetivo: { num: '1', den: '3' },
    }],
    ['asignacion', { costos: [[1, '1/3']], prohibidas: [{ origen: '1', destino: '2/2' }] }, {
      estado: 'optimo', valorObjetivo: { num: '1', den: '3' },
    }],
  ])('%s acepta los formatos del contrato', async (ruta, payload, esperado) => {
    const { status, body } = await post(ruta, payload);
    expect(status).toBe(200);
    expect(body.data).toMatchObject(esperado);
  });

  test.each([
    ['dual', { funcionObjetivo: ['1/0'], restricciones: [{ coeficientes: [1], b: 1 }] }],
    ['grafico', { funcionObjetivo: { tipo: 'MAX', c1: 'abc', c2: 0 }, restricciones: [{ id: 'r1', x1: 1, x2: 0, operador: '<=', rhs: 1 }] }],
    ['lemke', { tipo: 'qp', Q: [['1/0']], c: ['1'] }],
    ['transporte', { costos: [[1]], oferta: [1], demanda: [1], prohibidas: [{ origen: '1', destino: '1/2' }] }],
    ['asignacion', { costos: [[' ']] }],
  ])('%s rechaza valores inválidos con HTTP 400', async (ruta, payload) => {
    const { status, body } = await post(ruta, payload);
    expect(status).toBe(400);
    expect(body.issues.length).toBeGreaterThan(0);
  });
});
