import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CITY,
  buildServedCityIds,
  doesStoreServeCity,
  findCityById,
  inferStoreCityFromLegacy,
  isCityActiveInPlatform,
  isStoreMissingCity,
  resolveActiveCityIds,
  searchCities,
} from '../../src/lib/cities';
import { calculateDeliveryFee } from '../../src/lib/deliveryCalc';
import { Store } from '../../src/types/domain';

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 'store-test',
    slug: 'loja-teste',
    name: 'Loja Teste',
    category: 'Hambúrgueres',
    status: 'active',
    isOpen: true,
    ownerId: 'owner-1',
    whatsapp: '5511999990000',
    dispatchMode: 'manual',
    deliveryFeeBase: 8,
    city: 'São Paulo',
    state: 'SP',
    cityId: '3550308',
    servedCityIds: ['3550308', '3518800'],
    ...overrides,
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✔ ${name}`);
}

console.log('\n[Access Rules Unit Suite — Regras 1 e 2]');

test('Catálogo IBGE resolve São Paulo, Campinas, Belo Horizonte e Curitiba corretamente', () => {
  assert.equal(findCityById('3550308')?.city, 'São Paulo');
  assert.equal(findCityById('3509502')?.city, 'Campinas');
  assert.equal(findCityById('3106200')?.city, 'Belo Horizonte');
  assert.equal(findCityById('4106902')?.city, 'Curitiba');
  assert.equal(DEFAULT_CITY.cityId, '3550308');
});

test('Busca de cidade normaliza acentos e encontra por nome ou UF', () => {
  const spMatches = searchCities('Sao Paulo');
  assert.ok(spMatches.some((c) => c.cityId === '3550308'));
  const mgMatches = searchCities('MG');
  assert.ok(mgMatches.some((c) => c.cityId === '3106200'));
});

test('buildServedCityIds sempre inclui cityId principal sem duplicatas', () => {
  const result = buildServedCityIds('3550308', ['3518800', '3550308', '3534401']);
  assert.deepEqual(result, ['3550308', '3518800', '3534401']);
});

test('isStoreMissingCity identifica lojas sem cidade IBGE ou sem servedCityIds', () => {
  assert.equal(isStoreMissingCity(makeStore()), false);
  assert.equal(isStoreMissingCity(makeStore({ cityId: undefined, servedCityIds: undefined })), true);
  assert.equal(isStoreMissingCity(makeStore({ cityId: '', servedCityIds: [] })), true);
});

test('doesStoreServeCity valida estritamente se o cityId está em servedCityIds', () => {
  const spStore = makeStore({ cityId: '3550308', servedCityIds: ['3550308', '3518800'] });
  assert.equal(doesStoreServeCity(spStore, '3550308'), true);
  assert.equal(doesStoreServeCity(spStore, '3518800'), true);
  assert.equal(doesStoreServeCity(spStore, '3509502'), false);
  assert.equal(
    doesStoreServeCity(makeStore({ cityId: undefined, servedCityIds: undefined, city: undefined }), '3550308'),
    false
  );
});

test('inferStoreCityFromLegacy converte texto legado "Sao Paulo" para IBGE 3550308', () => {
  const inferred = inferStoreCityFromLegacy({ city: 'Sao Paulo', address: 'Rua Augusta - SP' });
  assert.equal(inferred?.cityId, '3550308');
  assert.equal(inferred?.state, 'SP');
});

test('isCityActiveInPlatform distingue cidades liberadas vs ainda não liberadas', () => {
  const cfg = { activeCityIds: ['3550308', '3509502', '3106200'], servedCities: [] };
  const activeIds = resolveActiveCityIds(cfg);
  assert.deepEqual(activeIds, ['3550308', '3509502', '3106200']);
  assert.equal(isCityActiveInPlatform('3550308', cfg), true);
  assert.equal(isCityActiveInPlatform('4106902', cfg), false);
});

test('calculateDeliveryFee bloqueia entrega para endereço fora das cidades atendidas pela loja', () => {
  const campinasStore = makeStore({
    city: 'Campinas',
    state: 'SP',
    cityId: '3509502',
    servedCityIds: ['3509502'],
  });
  const crossCity = calculateDeliveryFee(campinasStore, {
    cityId: '3550308',
    city: 'São Paulo',
    state: 'SP',
    neighborhood: 'Consolação',
  });
  assert.equal(crossCity.allowed, false);
  assert.match(crossCity.reason || '', /não entrega em/i);

  const sameCity = calculateDeliveryFee(campinasStore, {
    cityId: '3509502',
    city: 'Campinas',
    state: 'SP',
    neighborhood: 'Cambuí',
  });
  assert.equal(sameCity.allowed, true);
});

test('vite.config.ts isola chunks restritos (restricted-*) fora do precache PWA e remove atalhos restritos do manifest cliente', () => {
  const viteConfig = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.ok(viteConfig.includes("'restricted-master'"));
  assert.ok(viteConfig.includes("'restricted-panel'"));
  assert.ok(viteConfig.includes("'restricted-kitchen'"));
  assert.ok(viteConfig.includes("'restricted-courier'"));
  assert.ok(viteConfig.includes('**/restricted-*.js'));
  assert.ok(!viteConfig.includes("url: '/painel'"));
  assert.ok(!viteConfig.includes("url: '/entregador'"));
});

console.log(`\nALL ${passed} ACCESS RULES UNIT TESTS PASSED!`);
