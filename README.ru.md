# @hoshinotatsuya/net-guard

[![npm](https://img.shields.io/npm/v/@hoshinotatsuya/net-guard.svg)](https://www.npmjs.com/package/@hoshinotatsuya/net-guard)
[![CI](https://github.com/HoshinoTatsuya/net-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/HoshinoTatsuya/net-guard/actions/workflows/ci.yml)

[English](./README.md) · [Changelog](./CHANGELOG.md)

Когда сервис на Node.js скачивает URL, присланный пользователем, проверка строки URL всё равно пропускает во внутреннюю сеть `http://[::ffff:127.0.0.1]/`, имя, которое разрешается в `10.0.0.5`, и редирект на `169.254.169.254`; net-guard проверяет адрес в момент открытия соединения, во всех распространённых клиентах.

## Установка

```sh
npm install @hoshinotatsuya/net-guard
# only for the undici connector, dispatcher and safe fetch (with Node's built-in fetch too: the dispatcher comes from undici):
npm install undici
```

## Пример

```ts
import { createGuardedDispatcher, createSafeFetch } from '@hoshinotatsuya/net-guard';
import * as undici from 'undici';

// Every connection is checked when it is opened: the first URL, each redirect, every DNS answer.
const safeFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });

export async function fetchUserUrl(url: string): Promise<string> {
  // Rejects http://0x7f.1/, http://[::ffff:127.0.0.1]/, a name that resolves to 10.0.0.5
  // and a redirect to http://169.254.169.254/ before a connection to them is opened.
  const response = await safeFetch(url);
  return response.text();
}
```

Та же проверка есть для агентов `node:http(s)`, axios, got, `node:http2` и HTTP-прокси — см. [Использование и API](#использование-и-api). Как приходит отказ (`BlockedDestinationError` и его `stage`), показано в разделе [undici и fetch](#undici-и-fetch).

## Почему не X?

| Подход | Что проверяет | Что остаётся открытым (измерено, см. таблицы ниже) |
|---|---|---|
| Проверка строки URL (`new URL(url).hostname` плюс регулярное выражение или список частных диапазонов) | текст хоста; WHATWG URL сам превращает `0x7f.1`, `2130706433`, `127.1` и `0177.0.0.1` в `127.0.0.1`, поэтому регулярное выражение остановило все четыре | до внутреннего сервера дошли: `[::ffff:127.0.0.1]` (превращается в `[::ffff:7f00:1]`, а шаблон `127.` с ним не совпадает), NAT64 `[64:ff9b::7f00:1]`, имя, которое разрешается в `127.0.0.1`, DNS-ребиндинг, редирект на `169.254.169.254`, а при заданном `HTTP_PROXY` — цель-имя, которую скачал прокси |
| [`ip`](https://www.npmjs.com/package/ip) `isPublic` / [`private-ip`](https://github.com/frenchbread/private-ip), затем запрос | строку адреса: литерал из URL или каждый ответ `dns.lookup` | через оба до внутреннего сервера дошли DNS-ребиндинг и редирект на `169.254.169.254` (классификаторы строк по замыслу не видят ни второго ответа DNS, ни редиректа). Бюллетень `ip` [CVE-2024-29415](https://github.com/advisories/GHSA-2p57-rm9w-gvfp) называет `127.1`, `01200034567` и `::fFFf:127.0.0.1` ошибочно публичными в 2.0.1 и раньше, исправленной версии в нём нет; [CVE-2025-8020](https://github.com/advisories/GHSA-9h3q-32c7-r533): `private-ip` 3.0.2 и раньше не включает multicast `224.0.0.0/4` |
| [`ipaddr.js`](https://github.com/whitequark/ipaddr.js) плюс `dns.lookup`, затем запрос (сначала проверка, потом fetch) | литерал в любой форме `inet_aton` (все четыре остановлены, `10.0.0.5` тоже) и тот ответ DNS, который вы получили | до внутреннего сервера дошли DNS-ребиндинг (клиент разрешает имя заново при соединении) и редирект на `169.254.169.254` (каждый редирект нужно проверять так же вручную). ipaddr.js — хороший разборщик: брешь в том, когда идёт проверка, а не в разборе |
| Хук `lookup` в `http.Agent` (`new Agent({ lookup })`), даже с `isBlockedIp` из net-guard внутри | каждое имя, в момент соединения (имя, разрешающееся в `127.0.0.1`, и DNS-ребиндинг остановлены) | до внутреннего сервера дошёл каждый литерал адреса: четыре формы IPv4, `[::ffff:127.0.0.1]`, NAT64, `10.0.0.5` и редирект на `169.254.169.254`; с заданным `HTTP_PROXY` агент открыл единственное соединение — с прокси, а запрос к цели сделал сам прокси. Литерал Node соединяет без вызова `lookup`; тот же случай «control» есть в [`src/guarded-agent.spec.ts`](./src/guarded-agent.spec.ts) |
| [`request-filtering-agent`](https://github.com/azu/request-filtering-agent) | адрес соединения после DNS, литералы тоже, на каждом новом соединении `http(s).Agent`; IPv6 только внутри `2000::/3` | остановил все восемь векторов первой таблицы. По его README встроенный `fetch` Node не поддерживается, потому что не принимает `http.Agent` ([issue #23](https://github.com/azu/request-filtering-agent/issues/23)). Он впереди там, где что пропустить решает произвольная логика: `allowPrivateIPAddress: true` плюс колбэк `filter`; [разрешающие правила](#разрешающие-правила) net-guard — точные origin, привязанные к адресам, без колбэка |
| [`ssrf-req-filter`](https://github.com/y-mehta/ssrf-req-filter) | литерал хоста и разрешённый адрес (событие сокета `'lookup'`) в агентах `http(s)` для axios и node-fetch | остановил все восемь векторов первой таблицы. Его README на GitHub (в README версии 1.1.1 на npm этого ещё нет) называет известное ограничение: проверки нет, если задан свой `lookup` (например, `cacheable-lookup` или `config.lookup` у axios); undici и `fetch` не упоминаются |
| net-guard | адрес в момент соединения: агенты `http(s)`, коннектор и dispatcher undici, безопасный `fetch`, проверяющий каждый редирект, `http2.connect` и `CONNECT`-прокси | остановил все десять векторов-URL в обеих конфигурациях, которые гоняет стенд: axios с `createGuardedAxios` и безопасный `fetch` из [примера](#пример). Строка `HTTP_PROXY` остановлена потому, что ни одна из них не отдаёт запрос прокси: `createGuardedAxios` закрепляет `proxy: false` (axios не идёт через прокси, соединяется с целью сам, и агент её проверяет), а `Agent` из undici `HTTP_PROXY` не читает. Это выбор конфигурации, а не обнаружение атаки: он подходит приложениям, которым прокси не нужен, а там, где исходящий прокси сам и есть защита от SSRF, `proxy: false` его обходит. Для таких случаев есть [агенты для `CONNECT`-прокси](#lookup-http2-и-прокси), которые проверяют цель до того, как попросить прокси соединиться. Открыто: [разрешающие правила](#разрешающие-правила) — только точные origin (нет списков хостов с масками, нет «любое имя в этом диапазоне», нет колбэка); резолвер c-ares (по умолчанию) не читает `/etc/hosts`; got проверен против got 16.2.0 и 13.0.0 в матрице потребителей, а не юнит-тестами; см. [Гарантии и ограничения](#гарантии-и-ограничения) |

Измерено 2026-12-08 на net-guard 0.11.0 (те же ячейки, что на 0.10.0 днём раньше), Node.js 24.11.0, клиент — axios 1.21.1, стендом [`repro/ssrf-compare`](./repro/ssrf-compare) в контейнере без сети (все адреса, DNS-сервер и прокси висят на его loopback-интерфейсе). Каждый пакет используется так, как показывает его README; `ip`, `private-ip` и `ipaddr.js` проверяют литерал из URL или каждый ответ `dns.lookup` перед обычным запросом axios. net-guard идёт дважды: с axios (`createGuardedAxios`) и как пример выше (`createSafeFetch` поверх защищённого диспетчера undici, undici 7.10.0, без axios); столбцы у них одинаковые, поэтому в таблицах один. Без защиты до внутреннего сервера дошёл каждый вектор.

Четыре записи IPv4 после `new URL()` — один и тот же запрос к `127.0.0.1`, так что первая строка ниже — одно условие, записанное четырьмя способами. Если считать по условиям (литерал адреса, имя, ребиндинг, редирект), проверка строки пропустила 3 из 4, хук `lookup` — 2, `ip`, `private-ip` и `ipaddr.js` — по 2, три агента — ни одного; `repro/README.md` печатает оба подсчёта. У агентов строка ребиндинга — то же условие, что строка имени: своей проверки у них нет, имя разрешается один раз, при соединении.

| Вектор | проверка строки | хук `lookup` | `ip` 2.0.1 | `private-ip` 3.0.2 | `ipaddr.js` 2.5.0 | `ssrf-req-filter` 1.1.1 | `request-filtering-agent` 3.3.1 | **net-guard** |
|---|---|---|---|---|---|---|---|---|
| `0x7f.1`, `2130706433`, `127.1`, `0177.0.0.1` | остановлен | **дошёл** | остановлен | остановлен | остановлен | остановлен | остановлен | остановлен |
| имя, которое разрешается в `127.0.0.1` | **дошёл** | остановлен | остановлен | остановлен | остановлен | остановлен | остановлен | остановлен |
| DNS-ребиндинг (публичный адрес для проверки, `127.0.0.1` для соединения) | **дошёл** | остановлен | **дошёл** | **дошёл** | **дошёл** | остановлен | остановлен | остановлен |
| редирект с публичной страницы на `169.254.169.254` | **дошёл** | **дошёл** | **дошёл** | **дошёл** | **дошёл** | остановлен | остановлен | остановлен |
| литерал адреса `10.0.0.5` (без вызова `lookup`) | остановлен | **дошёл** | остановлен | остановлен | остановлен | остановлен | остановлен | остановлен |

Столбцы сторонних пакетов охватывают восемь векторов выше: формы адреса, имя, ребиндинг и редирект. Векторы mapped IPv6, NAT64 и прокси стенд гоняет только для net-guard и самописных подходов, поэтому следующая таблица — не сравнение со сторонними пакетами; README `request-filtering-agent`, например, называет IPv4-mapped и NAT64 среди адресов, которые он блокирует.

| Вектор | проверка строки | хук `lookup` | **net-guard** |
|---|---|---|---|
| `[::ffff:127.0.0.1]` | **дошёл** | **дошёл** | остановлен |
| NAT64 `[64:ff9b::7f00:1]` | **дошёл** | **дошёл** | остановлен |
| axios читает `HTTP_PROXY` (цель — имя, которое разрешается в `169.254.169.254`) | **дошёл** | **дошёл** | остановлен |

Строка про прокси — о том, где место проверке. axios сам читает `HTTP_PROXY`; с прокси приложение соединяется с прокси, а запрос к цели делает прокси. Ограничивать адреса назначения за прокси — задача самого прокси (его правила исходящего трафика), либо приложение проверяет цель до того, как передать запрос прокси. Цель в этой строке — имя, которое разрешается в `169.254.169.254`: проверка строки видит буквы, а хук видит только адрес прокси (без прокси тот же хук отверг имя `localtest.me` в первой таблице). `createGuardedAxios` из net-guard закрепляет `proxy: false` (запрос не может задать другое), поэтому проверка остаётся на цели; это выбор конфигурации, и он подходит только приложениям, которым прокси не нужен. Если адреса назначения у вас ограничивает исходящий прокси, `proxy: false` его обходит — берите вместо этого [`createGuardedProxyAgents`](#lookup-http2-и-прокси). Сначала проверяется цель, а прокси получает `CONNECT` на проверенный адрес; у этого есть своя цена в эксплуатации (см. [Гарантии и ограничения](#гарантии-и-ограничения)).

### Другие пакеты для той же задачи (стенд их не мерил)

Они тоже проверяют адрес при подключении — для `fetch`/undici или подменяя клиенты в рантайме; стенд выше их не гоняет, ячейки взяты из их README и метаданных npm (скачивания за месяц по 2026-12-06):

| Пакет | Что покрывает (по его README) | Где он впереди net-guard |
|---|---|---|
| [`guarded-fetch`](https://github.com/vercel-labs/guarded-fetch) 0.3.0, Apache-2.0, 7,5 млн/мес. | `fetch` на undici: предварительная проверка, затем разрешённый IP перепроверяется внутри подключения сокета, каждый шаг редиректа проверяется заново, вся цепочка ограничена 10 с, потолки размера — в обёртках для JSON и текста; точные доверенные внутренние origin (`trustedOrigins`; в исходниках 0.3.0 такой origin идёт через обычный `Agent` undici, так что адрес, в который он разрешается, не проверяется) | списки разрешённых хостов с масками (`allowedHosts`: только эти хосты, `*.` и `**.`); `opaqueErrors` — одно общее сообщение, которое можно показать пользователю; на редиректе в чужой origin выживают только `Accept*`, `Content-*` и `User-Agent` (net-guard срезает `authorization`, `cookie`, `proxy-authorization`, `host` и то, что перечислено в `sensitiveHeaders`, так что свой заголовок с API-ключом уйдёт на другой origin, если его не перечислить); Node ≥ 20.19 |
| [`@atproto-labs/fetch-node`](https://github.com/bluesky-social/atproto/tree/main/packages/internal/fetch-node) 0.6.0, MIT, 1,1 млн/мес. | безопасный `fetch` для Node 22+: IP проверяется при подключении, редиректы проверяются, по умолчанию HTTPS на 443, таймаут 10 с и потолок тела 512 КиБ | тот же DNS-дизайн, что у net-guard (поиск через `dns.Resolver` по умолчанию, `dns.lookup` с потолком в один вызов по запросу — и цена этого названа в README); свои правила через `checkUrl`; Node 22 |
| [`ssrf-guard`](https://github.com/jonathanong/ssrf-guard) 2.2.0, MIT, 0,47 млн/мес. | `validateUrl` возвращает проверенные адреса для закрепления; `safeFetch` резолвит один раз, закрепляет адреса в `Agent` из undici и перепроверяет каждый шаг редиректа; ядро работает и в Cloudflare Workers | отдаёт проверенные адреса вызывающему; чистое ядро для других рантаймов |
| [`@microsoft/antissrf`](https://github.com/microsoft/AntiSSRF) 1.0.0, MIT, 0,06 млн/мес. | политика и агенты `http(s)` с защитой от DNS rebinding и редиректов; та же библиотека есть для .NET и Python | белые списки доменов; один API на три языка |
| [Aikido Zen](https://github.com/AikidoSec/firewall-node) (`@aikidosec/firewall` 1.9.3), AGPL-3.0, 0,53 млн/мес. | встроенный в приложение файрвол, который подменяет клиенты в рантайме; SSRF — одна из атак, от которых он защищает | ничего не надо подключать к каждому клиенту; Node ≥ 16 |
| [Smokescreen](https://github.com/stripe/smokescreen), сетевые правила исходящего трафика | исходящий прокси с ACL; сетевые правила, закрывающие адрес метаданных или внутренние диапазоны | все клиенты, языки и дочерние процессы сразу, включая те, к которым net-guard не подключён |

net-guard добавляет одну политику на агенты `http(s)` (axios, got), undici и `fetch`, `http2.connect` и туннели `CONNECT`, а доказательство — стенд выше; пакет новый, сопровождающий один, версия до 1.0 (514 скачиваний за тот же месяц). Если сервис ходит наружу только через `fetch`, пакеты выше — более простой выбор; что бы вы ни выбрали, рядом должны стоять правила исходящего трафика на уровне сети.

## Воспроизвести самому

`sh repro/run.sh` собирает этот checkout, ставит сравниваемые пакеты ровно тех версий, что выше (только внутри `repro/`, без install-скриптов), и запускает сравнение в контейнере без сети; код выхода ненулевой, если net-guard пропустил хоть один вектор. Что показывает каждый скрипт и полный вывод — в [repro/README.md](./repro/README.md) (на английском).

## Что делает пакет

- Решает, публичен ли хост, URL или адрес: все формы IPv4, которые принимает `inet_aton`, IPv4-mapped и NAT64 в IPv6, зоны IPv6, внутренние зоны имён, службы метаданных облаков. [Что считается непубличным](#что-считается-непубличным)
- Применяет решение в момент открытия соединения: агенты `http`/`https` и защищённый `lookup` для `node:http(s)`, axios и got. [Агенты](#агенты-для-nodehttps-axios-и-got)
- Коннектор и dispatcher для undici и безопасный `fetch`, который проверяет каждый редирект и ограничивает число редиректов, размер тела и общее время. [undici и fetch](#undici-и-fetch)
- `http2.connect` и HTTP-прокси с `CONNECT`, которые получают уже проверенный адрес, так что прокси имя не разрешает. [`lookup`, http2 и прокси](#lookup-http2-и-прокси)
- DNS, который не морит процесс голодом: c-ares по умолчанию или системный резолвер под общим на процесс потолком. [Выбор резолвера](#выбор-резолвера)
- Точные разрешающие правила для собственных внутренних origin приложения, каждое привязано к адресам, в которые может разрешаться его имя. [Разрешающие правила](#разрешающие-правила)
- Хук аудита `onBlocked` и счётчики по шагам. [Аудит и метрики](#аудит-и-метрики)
- При сомнении — отказ: неразборный адрес, сбой резолвера или пустой ответ DNS означают «нельзя». [Поведение при отказах](#поведение-при-отказах)

## Содержание

- [Предыстория](#предыстория)
- [Требования](#требования)
- [Проверка значения до запроса](#проверка-значения-до-запроса)
- [Что считается непубличным](#что-считается-непубличным)
- [Использование и API](#использование-и-api)
- [Производительность](#производительность)
- [Гарантии и ограничения](#гарантии-и-ограничения)
- [Поведение при отказах](#поведение-при-отказах)
- [Совместимость](#совместимость)
- [Проверка и разработка](#проверка-и-разработка)
- [Безопасность](#безопасность)

## Предыстория

**Защита от SSRF для Node.js.** Когда сервис скачивает URL, который ему дали пользователь, настройка вебхука или обойдённая страница, адрес назначения обязан быть *публичным* — не ваш Redis, не админка во внутренней сети, не исходящий прокси и не служба метаданных облака `169.254.169.254`.

Самописная проверка обычно ломается одним из способов: разбирает только канонические адреса (`0x7f.1`, `2130706433`, `0177.0.0.1`, `[::ffff:127.0.0.1]` доходят до loopback и через libcurl, и через Node), проверяет имя, а клиент соединяется по другому ответу DNS (DNS-ребиндинг), проверяет первый URL, но не редирект на `http://169.254.169.254/`, или защищает `lookup`, тогда как литералы адресов соединяются без него. Пакет решает вопрос публичности в одном месте и применяет решение **в момент соединения** во всех распространённых клиентах:

- **проверки** — `nonPublicHostReason`, `nonPublicUrlReason`, `nonPublicResolvedReason`, `isBlockedIp`;
- **применение** — защищённые агенты `http`/`https`, защищённый `lookup`, коннектор и dispatcher undici, безопасный `fetch` (каждый редирект проверяется заново, потолки тела, времени и редиректов), защищённые экземпляры axios и got, которые отвергают настройки запроса в обход агентов, `http2.connect` и HTTP-прокси с `CONNECT`, которые получают уже проверенный адрес;
- **DNS, который не морит процесс голодом** — c-ares по умолчанию (сокеты в цикле событий; таймаут действительно отменяет запрос) или системный резолвер под общим на процесс потолком одновременных поисков;
- **аудит** — хук `onBlocked` и счётчики по шагам.

При сомнении — отказ: неразборный адрес, сбой резолвера, пустой ответ DNS, адрес вне глобального unicast IPv6.

Пакет строже самописной проверки на `node:net` `BlockList`, которая по форме имени отсекает только `localhost`: имена без точки, внутренние зоны и формы вида `0x7f.1` / `2130706433` отвергаются по форме, а не только после DNS. Переходя с такой проверки, перед выкаткой прогоните свои сквозные тесты.

## Требования

| Требование | |
|---|---|
| Node.js | ≥ 24 |
| `undici` | `^7.10.0 \|\| ^8.0.0`, необязательный peer. Пакет его не импортирует — модуль передаёт вызывающий, зависимости в рантайме нет. Со встроенным `fetch` Node ставьте ту мажорную версию undici, что встроена в Node, или более старую (Node 24 — undici 7) |

Пакет — CommonJS с декларациями типов, грузится и из ESM.

## Проверка значения до запроса

```ts
import { get } from 'node:https';
import {
  createGuardedAgents,
  isBlockedIp,
  nonPublicHostReason,
  nonPublicResolvedReason,
  nonPublicUrlReason,
} from '@hoshinotatsuya/net-guard';
```

```ts
export async function validateUserInput(url: string, host: string): Promise<void> {
  console.log(nonPublicUrlReason(url)); // scheme, port and host of the whole URL; null = allowed
  console.log(nonPublicHostReason('0x7f.1')); // the reason text: 127.0.0.1 is not public
  console.log(nonPublicHostReason('example.com')); // null
  console.log(await nonPublicResolvedReason(host)); // checks EVERY address from DNS; a DNS failure is a refusal
}
```

Весь код этого README — выдержки из [`examples/`](./examples): `pnpm run typecheck` компилирует их против исходников пакета, а тест (`src/readme-examples.spec.ts`) краснеет, если блок README разошёлся с примерами.

Клиенты: `node:http(s)` — `createGuardedAgents`; undici и `fetch` — `createGuardedDispatcher` / `createGuardedConnect` / `createSafeFetch`; axios — `createGuardedAxios`; got — `createGuardedGot`; `node:http2` — `createGuardedHttp2Connect`; за HTTP-прокси — `createGuardedProxyAgents` или `proxy` у коннектора undici.

## Что считается непубличным

| | Отказ |
|---|---|
| IPv4 | `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4` и Azure WireServer `168.63.129.16/32` (`BLOCKED_IPV4_SUBNETS`) |
| IPv6 | всё вне глобального unicast `2000::/3`, а также `::/96`, `::ffff:0:0:0/96`, `64:ff9b:1::/48`, `100::/64`, `2001::/23`, `2001:db8::/32`, `2002::/16`, `3fff::/20`, `5f00::/16`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8` (`BLOCKED_IPV6_SUBNETS`). IPv4-mapped (`::ffff:a.b.c.d`) и NAT64 (`64:ff9b::/96` и ваши `extraNat64Prefixes`) судятся по встроенному IPv4: NAT-шлюз AWS транслирует `64:ff9b::/96` в IPv4-сервисы той же или связанной VPC ([документация AWS](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-nat64-dns64.html)), поэтому `64:ff9b::a00:5` отвергается так же, как `10.0.0.5`. Зона (`fe80::1%eth0`) разбирается; `isBlockedIp` адрес с зоной отвергает всегда |
| формы адреса | все формы, которые принимают libcurl и `inet_aton`: шестнадцатеричная (`0x7f.1`), одно число (`2130706433`), короткая (`127.1`), точка в конце; октет с ведущим нулём (`012.0.0.1`, у libcurl — восьмеричный) — неразборная форма, то есть отказ |
| имена | без точки, `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`, `*.lan`, `*.corp`, `*.home`, `*.svc` (короткие имена сервисов Kubernetes: `billing.prod.svc`; `svc` — не делегированный домен верхнего уровня), `metadata.tencentyun.com` (`BLOCKED_NAME_SUFFIXES`) — отказ до DNS; любое другое имя — отказ, если **хоть один** его адрес из DNS непубличный |
| порты и схемы | по умолчанию только порты 80 и 443 и схемы `http:`/`https:` (агенты, коннектор, http2, прокси, безопасный fetch, проверки URL); при соединении порт вне 1–65535 и любая схема, кроме `http:`/`https:` (http2 принимает любой URL), — отказ и с `allowedPorts: 'any'` |
| учётные данные в URL | `user:pass@` (или только пользователь, или только пароль) перед хостом — отказ проверок URL и безопасного fetch, шаг `userinfo` |
| unix-сокеты | `socketPath` в настройках клиента — отказ; `path`, `socketPath` или `socket` в настройках сессии `createGuardedHttp2Connect` — отказ |

`CLOUD_METADATA_ENDPOINTS` перечисляет службы метаданных AWS, GCP, Azure, Yandex Cloud, Alibaba, Oracle, DigitalOcean, Tencent и OpenStack (имена, IPv4, IPv6); тест сверяет, что встроенная политика закрывает каждую запись. Для этого во встроенных списках есть Azure WireServer `168.63.129.16/32` (публичный диапазон) и имя `metadata.tencentyun.com` (публичная зона, внутри облака — link-local). Все экспортируемые списки заморожены.

**Свои правила** только сужают и никогда не открывают: `extraBlockedSubnets` (CIDR, IPv4 и IPv6 вперемешку), `extraBlockedNameSuffixes` (зоны; юникод → punycode, `.Corp.Example.` → `corp.example`), `extraNat64Prefixes` (ровно `/96`). IPv4-подсеть действует и на встроенный IPv4 (`::ffff:a.b.c.d`, NAT64); IPv6-подсеть — и на сами эти префиксы (`::ffff:0:0/96` закрывает все mapped). Опечатка (без длины префикса, префикс длиннее адреса, `*.corp`, пустая зона, мусор после префикса) — исключение, а не молча пропущенное правило. Эти настройки принимают все функции и фабрики ниже. Открыть точный origin можно отдельным механизмом: [разрешающие правила](#разрешающие-правила).

## Использование и API

### Проверки

| Функция | Ответ | Заметки |
|---|---|---|
| `nonPublicHostReason(host, options?)` | причина (`string`) или `null` | только форма хоста, без DNS: литералы, имена, зоны. `allowPort: true` снимает порт (`example.com:8080`, `[::1]:443`); `false` запрещает порт в любой форме; без опции порт у имени и IPv4 — отказ, `[IPv6]:порт` снимается |
| `nonPublicUrlReason(url, options?)` | причина или `null` | схема (`allowedSchemes`), порт (`allowedPorts`, `'any'` — без проверки), форма хоста. URL с учётными данными (`user:pass@`) — причина (шаг `userinfo`). Неразборный URL — причина, а не исключение |
| `nonPublicResolvedReason(host, lookup?, options?)` | `Promise<причина \| null>` | форма хоста, затем **каждый** адрес из DNS. Сбой резолвера, таймаут (`lookupTimeoutMs`, по умолчанию 10 с) и пустой ответ — причины. Сама по себе DNS-ребиндинг не закрывает — для соединения берите агент или коннектор |
| `isBlockedIp(address, policy?)` | `boolean` | для адреса, который у вас уже есть: `socket.remoteAddress`, `PRIMARY_IP` у libcurl. Неразборный → `true` |

Причины — текст для человека (по-английски, например `address 127.0.0.1 is not public`); для решения сравнивайте с `null`.

Подробности о хосте: голый IPv6 порта не несёт никогда (`::1:443` — это адрес). Порт вне 1–65535, пустой порт (`[::1]:`) и мусор после скобки — отказ. Зона у глобального IPv6-адреса — нестандартная форма, отказ со своей причиной.

### Агенты для `node:http(s)`, axios и got

`createGuardedHttpAgent(options?)`, `createGuardedHttpsAgent(options?)`, `createGuardedAgents(options?)` → `{ http, https }`. Настройки — обычные настройки `http.Agent`/`https.Agent` плюс настройки защиты: политика, `allowedPorts` (по умолчанию `[80, 443]` или `'any'`), `resolver` (`'c-ares'` по умолчанию или `'system'`), `resolve` (свой резолвер), `lookupTimeoutMs`, `onBlocked` и [`allow` с `onAllowedByRule`](#разрешающие-правила). Литералы адресов проверяются в `createConnection` (Node соединяет литералы без `lookup`), имена — через защищённый `lookup`; `lookup` из настроек запроса его не подменяет. Собственная настройка прокси Node `proxyEnv` (Node 24.5+) — исключение при создании: с ней Node отдаёт запрос прокси, а цель — строкой, и ни `createConnection`, ни `lookup` цели не увидели бы (до 0.10.0 имя, разрешающееся в `127.0.0.1`, так проходило); для прокси берите `createGuardedProxyAgents`. Отказ — `'error'` у запроса с `BlockedDestinationError`; сокет не создаётся. Берите **пару**: клиенты выбирают агент по протоколу цели, и редирект на `http://` иначе ушёл бы через глобальный агент.

Почему агент, а не просто `new http.Agent({ lookup: guardedLookup })`: для `http://169.254.169.254/` и `http://127.0.0.1/` `net` соединяется без вызова `lookup`, и запрос уходит (проверено на сервере на 127.0.0.1: статус 200 и одно соединение). С undici то же самое: одного `connect.lookup: guardedLookup` мало, литерал и редирект на литерал проходят — берите `createGuardedConnect(buildConnector)`.

```ts
// axios: an instance that connects only through the guarded agents, whatever a request passes.
export const api = createGuardedAxios(
  axios,
  { ...policy, timeoutMs: 10_000 },
  { baseURL: 'https://api.example.com' },
);
```

axios и got принимают любую настройку и в отдельном запросе, поэтому объект настроек с защищёнными агентами — лишь значение по умолчанию, которое один запрос может отбросить: в axios 1.21.1 `httpVersion: 2`, другой или `null`-агент, `adapter: 'fetch'` или `proxy` в одном запросе дошли до сервера на `127.0.0.1` через `axios.create(settings)`, а в got то же сделали другой агент, `http2: true` без https-агента и `h2session` через `got.extend(settings)` (таблица ниже). Поэтому пакет сам создаёт экземпляр и проверяет запрос в последней точке, которую клиент даёт увидеть:

- `createGuardedAxios(axios, options?, config?)` → экземпляр axios (вызывает `axios.create`; модуль или ваш экземпляр). Закреплены: защищённые `httpAgent`/`httpsAgent` (одна проверка на оба), `proxy: false`, `httpVersion: 1`, `adapter: 'http'` и потолки `maxRedirects`, `maxContentLength`/`maxBodyLength`, `timeout`; `config` — всё остальное (`baseURL`, `headers`, ...), закреплённый ключ в нём — исключение. Каждый запрос проверяется после всех интерцепторов и трансформаций (проверка — последний `transformRequest`, у которого `this` — тот самый config, что axios отдаёт адаптеру), каждый шаг редиректа — после вашего `beforeRedirect`, а `instance.create()` возвращает защищённый дочерний экземпляр. Запрос, который соединился бы в обход агентов, отвергается до соединения с `ERR_NET_GUARD_CLIENT_OPTION`: другой агент (`null` и `false` означают глобальный агент Node), `proxy` не `false` (объект, или `null`/`undefined`, при которых axios читает `HTTP_PROXY`: прокси получил бы цель без проверки; берите `createGuardedProxyAgents`), `httpVersion: 2` (axios открывает собственную http2-сессию; берите `createGuardedHttp2Connect`), другой `adapter`, `transport`, `socketPath`. `lookup` и `family` пропускаются: агент разрешает каждое соединение своим lookup. `timeout` у axios — не общий потолок, как `timeoutMs` у безопасного fetch: таймер до заголовков ответа (через редиректы), потом таймаут простоя сокета, так что тело, которое приходит по капле, в сумме не ограничено; для общего потолка передавайте `signal: AbortSignal.timeout(ms)` в каждый запрос. `maxContentLength` в axios 1.21.1 ограничивает и потоковые ответы (`responseType: 'stream'`; по его исходникам, старые версии — только буферизованные). Агенты соединяются только по `http:` и `https:` (axios и follow-redirects отвергают другие протоколы, `data:` разбирается локально), поэтому `allowedSchemes` здесь передавать некуда.
- `createGuardedGot(got, options?, defaults?)` → экземпляр got (вызывает `got.extend`; got — только ESM, передайте тот `got`, что импортируете). Он задаёт опции got `request` функцию, которая соединяется только через защищённый агент протокола URL; got вызывает её с нативными настройками после всех хуков, на каждом редиректе и повторе, поэтому другой агент, `agent: { http: false }` или его отсутствие, `createConnection`, unix-сокет и `h2session` отвергаются там с `ERR_NET_GUARD_CLIENT_OPTION`, а `http2: true` до собственного http2-пула got не доходит (got 16 отправляет запрос через https-агент по HTTP/1.1; got 13 передаёт все свои агенты и получает отказ). Запрос или хук, который подменяет сам `request`, отвергается проверкой в `beforeRequest`, которую защита держит последней в списке. Ещё закреплены `http2: false` и потолки `maxRedirects`, `timeout.request`; `defaults` — всё остальное (`prefixUrl`, `headers`, `hooks`, `retry`, ...), а `agent`, `request`, `http2: true`, `h2session` или `createConnection` в нём — исключение. `timeout.request` (из `timeoutMs`) — один таймер на попытку, замер с 600 мс против loopback-сервера: got 16.2.0 считает в нём все шаги редиректа и тело (два шага по 400 мс: `ETIMEDOUT` на 606 мс; тело, идущее по капле 1,2 с: на 603 мс, и при чтении потоком); got 13.0.0 запускает его заново на каждом редиректе (два шага ответили через 806 мс) и тело считает. got повторяет GET, упавший по таймауту (по умолчанию дважды, с паузой): тело по капле упало только через 4,9 с, поэтому для общего потолка передайте `retry: { limit: 0 }` в `defaults`. Потолка размера тела у got нет: недоверенное тело читайте потоком со своим счётчиком или берите `createSafeFetch`.
- Обе обёртки строят одну проверку на пару агентов (`createGuardedAgents`): политика и правила компилируются один раз. Код, который вы отдаёте клиенту (интерцептор, хук, трансформация), работает с правами вашего приложения: защита перепроверяет то, что он оставил в настройках, в точках выше, но код, открывающий собственный сокет, вне любой обёртки клиента.

Каждая настройка запроса, которой можно открыть соединение в обход агентов, проверена против loopback-серверов скриптом [`scripts/client-options-probe.mjs`](./scripts/client-options-probe.mjs) (часть `scripts/consumer-matrix.sh`; Node 24.22.1, 2026-12-08). «Дошёл до сервера» — сервер, который защита обязана отвергнуть, увидел соединение или обслужил запрос; «пропускается» — настройка принята, потому что решает по-прежнему агент:

| клиент | настройка запроса (или код, который передаёт запрос) | объект настроек (0.10.0): axios 1.21.1, got 16.2.0 | объект настроек: got 13.0.0 | `createGuardedAxios` / `createGuardedGot` |
|---|---|---|---|---|
| axios | (нет): GET на loopback-сервер | отказ агента | — | пропускается; агент отвергает цель |
| axios | httpVersion: 2 | **дошёл до сервера** | — | отказ до соединения |
| axios | httpVersion: 2, http2Options: { rejectUnauthorized: false } (https) | **дошёл до сервера** | — | отказ до соединения |
| axios | httpAgent: new http.Agent() | **дошёл до сервера** | — | отказ до соединения |
| axios | httpsAgent: new https.Agent() | **дошёл до сервера** | — | отказ до соединения |
| axios | httpAgent: undefined | отказ агента | — | пропускается; агент отвергает цель |
| axios | httpAgent: null | **дошёл до сервера** | — | отказ до соединения |
| axios | httpAgent: false | **дошёл до сервера** | — | отказ до соединения |
| axios | transport: node:http | отказ агента | — | отказ до соединения |
| axios | adapter: "fetch" | **дошёл до сервера** | — | отказ до соединения |
| axios | adapter: функция | **дошёл до сервера** | — | отказ до соединения |
| axios | socketPath | отказ агента | — | отказ до соединения |
| axios | lookup: answers 127.0.0.1 для имени, которое защита не разрешит | отказ: свой lookup агента (`ENOTFOUND`) | — | пропускается; агент разрешает своим lookup (`ENOTFOUND`) |
| axios | family: 4 (localhost) | отказ агента | — | пропускается; агент отвергает цель |
| axios | proxy: { host: <разрешённый хост> } | **дошёл до сервера** | — | отказ до соединения |
| axios | proxy: null + HTTP_PROXY=<разрешённый хост> | **дошёл до сервера** | — | отказ до соединения |
| axios | maxRedirects: 0 | отказ агента | — | пропускается; агент отвергает цель |
| axios | редирект с разрешённого на loopback (maxRedirects по умолчанию) | отказ агента | — | пропускается; агент отвергает цель |
| axios | maxRedirects: 20, редирект с разрешённого на loopback | отказ агента | — | пропускается; агент отвергает цель |
| axios | beforeRedirect подменяет agents.http | **дошёл до сервера** | — | отказ до соединения |
| axios | beforeRedirect задаёт socketPath | отказ агента | — | отказ до соединения |
| axios | transformRequest задаёт this.httpAgent | **дошёл до сервера** | — | отказ до соединения |
| axios | transformRequest задаёт this.adapter = "fetch" | **дошёл до сервера** | — | отказ до соединения |
| axios | интерцептор запроса задаёт httpAgent | **дошёл до сервера** | — | отказ до соединения |
| axios | instance.create({}) — дочерний, httpVersion: 2 | **дошёл до сервера** | — | отказ до соединения |
| axios | подменён instance.defaults.httpAgent | **дошёл до сервера** | — | отказ до соединения |
| got | (нет): GET на loopback-сервер | отказ агента | отказ агента | пропускается; агент отвергает цель |
| got | http2: true (https) | отказ агента | **дошёл до сервера** | пропускается; агент отвергает цель (got 13: отказ до соединения) |
| got | http2: true, agent: { https: undefined } | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | http2: true, agent: { https: undefined, http2: undefined } | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | agent: { http: new http.Agent() } | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | agent: { http: undefined } | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | agent: { http: false } | **дошёл до сервера** | ошибка got (`agent: false` got 13 отвергает сам) | отказ до соединения (got 13: got 13 отвергает сам) |
| got | request: http.request | отказ агента | отказ агента | отказ до соединения |
| got | createConnection: net.connect | отказ агента | отказ агента | отказ до соединения |
| got | dnsLookup: answers 127.0.0.1 для имени, которое защита не разрешит | отказ: свой lookup агента (`ENOTFOUND`) | отказ: свой lookup агента (`ENOTFOUND`) | пропускается; агент разрешает своим lookup (`ENOTFOUND`) |
| got | dnsCache: true (localhost) | отказ агента | отказ агента | пропускается; агент отвергает цель |
| got | dnsLookupIpVersion: 4 (localhost) | отказ агента | отказ агента | пропускается; агент отвергает цель |
| got | enableUnixSockets + unix: URL | отказ агента | отказ агента | отказ до соединения |
| got | h2session: сессия, открытая вызывающим | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | hooks.beforeRequest подменяет agent | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | hooks.beforeRequest задаёт request | отказ агента | отказ агента | отказ до соединения |
| got | редирект с разрешённого на loopback | отказ агента | отказ агента | пропускается; агент отвергает цель |
| got | maxRedirects: 20, редирект с разрешённого на loopback | отказ агента | отказ агента | пропускается; агент отвергает цель |
| got | hooks.beforeRedirect подменяет agent | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | got.extend({ agent }) — дочерний | **дошёл до сервера** | **дошёл до сервера** | отказ до соединения |
| got | got.extend({ request }) — дочерний | отказ агента | отказ агента | отказ до соединения |
| axios | NODE_USE_ENV_PROXY=1 + HTTP_PROXY (env) | отказ агента | — | пропускается; агент отвергает цель |
| got | NODE_USE_ENV_PROXY=1 + HTTP_PROXY (env) | отказ агента | отказ агента | пропускается; агент отвергает цель |

- Потолки: `maxRedirects` (5), `maxResponseBytes` (10 МиБ), `timeoutMs` (30 с) — `NET_GUARD_DEFAULTS`.

### undici и fetch

```ts
// Every connection of this Agent is checked, the first one and after each redirect.
const dispatcher = createGuardedDispatcher(undici, { agent: { keepAliveTimeout: 10_000 } });

// Redirects (≤ 5), body size (≤ 10 MiB) and total time (≤ 30 s) are capped; credentials do not follow
// a redirect to another origin.
const safeFetch = createSafeFetch({ dispatcher, fetch: undici.fetch, sensitiveHeaders: ['x-api-key'] });

export async function download(url: string): Promise<string | null> {
  try {
    const response = await safeFetch(url);
    return await response.text();
  } catch (error) {
    // URL checks (first URL and every redirect) throw BlockedDestinationError; a refused connection (a name that
    // resolves to an internal address) arrives as fetch's TypeError with the BlockedDestinationError in `cause`.
    const blocked = error instanceof BlockedDestinationError ? error : (error as { cause?: unknown }).cause;
    if (blocked instanceof BlockedDestinationError) {
      return null; // blocked.stage: host | address | empty-answer | port | scheme | socket-path
    }
    if ((error as { code?: unknown }).code === NET_GUARD_ERROR_CODE.responseTooLarge) {
      return null;
    }
    throw error;
  }
}
```

- `createGuardedDispatcher(undici, { agent?, connect?, proxy?, proxyConnectTimeoutMs?, ...guard })` → `undici.Agent` с защищённым коннектором (`agent.connect` отвергается — коннектор наш).
- `createGuardedConnect(buildConnector, options?)` → коннектор для своего `Agent`: проверяет хост **каждого** соединения (первого и после каждого редиректа) до сокета; `connect.socketPath` отвергается.
- Встроенный `fetch` Node принимает тот же dispatcher: `fetch(url, { dispatcher })`, а `createSafeFetch({ dispatcher })` без `fetch` берёт именно его. Dispatcher всё равно создаётся из пакета `undici`, и встроенный `fetch` принимает `Agent` только той мажорной версии undici, что встроена в Node, или более старой: Node 24 содержит undici 7 и отвергает `Agent` из undici 8 с `UND_ERR_INVALID_ARG` (любой `Agent`, защищённый или нет); Node 26 содержит undici 8 и принимает оба. Это проверяют [`src/global-fetch.spec.ts`](./src/global-fetch.spec.ts) и матрица потребителей. Под Jest отказ приходит в тест обычной `Error` с текстом защиты в `cause` (встроенный `fetch` живёт в другом realm); в обычном процессе в `cause` лежит `BlockedDestinationError`.
- `createSafeFetch({ dispatcher, fetch?, maxRedirects, maxResponseBytes, timeoutMs, allowedPorts, allowedSchemes, sensitiveHeaders, onBlocked, ...policy })` → `(input, init?) => Promise<Response>`. `dispatcher` **обязателен** и должен быть получен из `createGuardedDispatcher` (или из его `compose()`, который защиту сохраняет): проверка URL видит только форму хоста, а имена, разрешающиеся во внутренние адреса, и DNS-ребиндинг закрывает коннектор. Любой другой dispatcher (простой `undici.Agent`, `Agent` вокруг `createGuardedConnect`, собранный вручную, `RetryAgent` или `ProxyAgent` вокруг защищённого) — исключение при создании; до 0.11.0 он принимался, и проверялся только синтаксис URL. Метка — ключ `Symbol.for`, поэтому dispatcher из другой копии net-guard ≥ 0.11.0 в процессе распознаётся. Ввод, который бросает исключение до запроса (неразборный URL, неверный заголовок, signal не `AbortSignal`), таймера после себя не оставляет. Каждый редирект проверяется до перехода; `authorization`, `cookie`, `proxy-authorization`, `host` и ваши `sensitiveHeaders` на другой origin не уходят; 303, а также POST на 301/302, становятся GET без тела; тело ограничивается по `content-length` и при чтении (источник отменяется); общее время включает редиректы и чтение тела; ответы без тела (204, 205, 304, HEAD) обрабатываются до проверки размера. Ошибки: `BlockedDestinationError`, `ERR_NET_GUARD_TOO_MANY_REDIRECTS`, `ERR_NET_GUARD_RESPONSE_TOO_LARGE`, `ERR_NET_GUARD_FETCH_TIMEOUT`.

### `lookup`, http2 и прокси

- `guardedLookup` / `createGuardedLookup(options?)` — форма `dns.lookup` (колбэк, `all`, `family`, `hints`, `order`): разрешает имя во **все** адреса и отказывает с `BlockedDestinationError`, если хоть один непубличный, так что клиент соединяется ровно по проверенному ответу. Один он от литералов адресов не защищает — предпочитайте агенты и коннектор.
- `createGuardedHttp2Connect(options?)` → замена `http2.connect` (`node:http2` идёт мимо агентов `http(s)`). Запрещённая форма хоста, литерал или порт — исключение из вызова; имя, разрешившееся во внутренний адрес, — `'error'` у сессии.
- `createGuardedProxyAgents({ proxy, proxyConnectTimeoutMs = 10 000, ...agentOptions })` → `{ http, https }` для `node:http(s)`, axios, got; для undici передайте `proxy` коннектору или dispatcher. С прокси приложение соединяется с **прокси**, а запрос к цели делает прокси: ограничивать адреса назначения там — задача самого прокси (его правила исходящего трафика), либо приложение проверяет цель до того, как передать запрос прокси. Эти агенты делают второе: цель проверяется как обычно, а прокси получает `CONNECT <проверенный литерал адреса>:<порт>` — сам он имя не разрешает, так что DNS-ребиндинг между проверкой и соединением закрыт; TLS к цели идёт внутри туннеля, с SNI. Учётные данные прокси — в URL (`http://user:pass@proxy:3128`); достаточно одного пользователя или одного пароля (`http://:token@proxy:3128` отправляет `Proxy-Authorization: Basic` от `:token`, как curl и встроенная поддержка прокси в Node; `ProxyAgent` из undici без обеих частей не отправляет ничего). Заголовок ответа прокси длиннее 16 КиБ — отказ, как бы он ни был разбит на пакеты. Обычный HTTP тоже идёт туннелем (`CONNECT адрес:80`); прокси, разрешающий `CONNECT` только на 443, его отвергнет, и это `ERR_NET_GUARD_PROXY_TUNNEL_FAILED`, а не обход. У передачи адреса вместо имени два следствия для эксплуатации: правила прокси, которые сверяют имя хоста из запроса, его не увидят (ACL у [Smokescreen](https://github.com/stripe/smokescreen), например, применяется только к именам в том виде, в каком они пришли в запросе), а внешние имена приложению приходится разрешать самому — в сети, где их умеет разрешать только прокси, защищённый lookup не получит ответа, и запрос будет отвергнут.

```ts
// node:http2 bypasses http(s) agents: use the guarded connect.
const connect = createGuardedHttp2Connect({ ...policy, allowedPorts: [443, 8443] });
export const openSession = (authority: string) => connect(authority);

// Behind an HTTP proxy: the target is checked, the proxy gets CONNECT to the checked address literal.
export const proxied = createGuardedProxyAgents({ proxy: 'http://proxy.example:3128', ...policy });
```

### Порты и схемы

`allowedPorts` (по умолчанию `[80, 443]`, `'any'` — без проверки) действует у агентов, коннектора undici, http2, прокси, безопасного fetch и `nonPublicUrlReason`; `allowedSchemes` (по умолчанию `http:`/`https:`) — у проверок URL; порт схемы по умолчанию берётся из одной таблицы для проверок URL и `allow.match` (`ws:` 80, `wss:` 443; схеме без такого порта нужен явный порт в `allowedPorts`). При соединении проверка пропускает только `http:` и `https:` и порт от 1 до 65535, и с `'any'` тоже (порт `0` раньше превращался в порт по умолчанию в коннекторах, а `wss://` в http2 — в обычный TCP на порт 80). SSRF на внутренний порт публичного адреса (Redis на :6379, панель на :8080) — тот же класс, что внутренний адрес. Пустой список — исключение, а не «без ограничений».

### Разрешающие правила

Разрешающее правило пропускает собственные вызовы приложения к одному внутреннему origin, который политика запрещает. Это **пара**: запрошенный origin (схема, хост, порт) И адреса, в которые хост может разрешаться. Обе стороны проверяются в момент соединения, на том ответе DNS, с которым соединяется сокет:

- **другое имя, направленное на разрешённый адрес, правилом не пропускается:** если `models.internal` привязан к `10.20.0.0/24`, имя, которое атакующий направил на `10.20.0.7`, решает политика, как и раньше (отказ, шаг `address`). Разрешённый адрес сам по себе пропуском не является;
- **разрешённое имя, направленное в другое место, получает отказ:** если `models.internal` начал разрешаться в `169.254.169.254` или получил вторую запись вне правила, соединение отклоняется с шагом `rule-address` — на следующем новом соединении (keep-alive переиспользует уже проверенное). Разрешённое имя само по себе пропуском не является, и отката к «адрес публичный, значит можно» нет.

```ts
const allow = createAllowRules([
  { origin: 'https://models.internal:8443', addresses: ['10.20.0.0/24'], label: 'models' },
  { origin: 'http://10.0.0.5:8080', label: 'legacy-billing' },
]);
// The application's own calls:
const internal = createGuardedDispatcher(undici, { allow, onAllowedByRule: (e) => log.debug(e) });
// User-supplied URLs: a separate dispatcher WITHOUT rules.
const userFetch = createSafeFetch({ dispatcher: createGuardedDispatcher(undici), fetch: undici.fetch });
```

- **Только точные.** `origin` — `http://` или `https://`, один хост и необязательный порт (иначе порт схемы по умолчанию): без масок, userinfo, пути, query и fragment. `http:` и `https:` означают простой TCP и TLS, поэтому `ws://` и `wss://` попадают под них. Хост сравнивается после той же канонизации, что и у каждого запроса (нижний регистр, punycode, без точки в конце; `https://h` и `https://h:443` — один origin). Origin — точный текст: пробелы, управляющие символы и percent-кодирование — отказ, их не обрезают и не декодируют; имя может отличаться от канонической формы только регистром, одной точкой в конце или записью в Юникоде вместо punycode (`ｍodels.internal` с полноширинной буквой — отказ); порт пишется без ведущих нулей. Адресный литерал пишется канонически (`127.0.0.1`, а не `0x7f.1`; `[fd00::5]`, а не `[FD00:0::5]`), проходит те же проверки, что и элемент `addresses` (поэтому `0.0.0.0` и `[::]`, которые ОС соединяет с loopback, — отказ), и не принимает `addresses`: литерал и есть адрес. Origin с именем требует их: IP или CIDR, записанные канонически (`::1`, а не `::0.0.0.1`; `/32`, а не `/032`), в которых должен лежать **каждый** адрес ответа (ответы IPv4-mapped и NAT64 сравниваются по их IPv4).
- **Один объект на все клиенты.** Передайте один и тот же результат `createAllowRules(...)` как `allow` в агенты (`createGuardedAgents`, `createGuardedAxios`, `createGuardedGot`), `createGuardedConnect`, `createGuardedDispatcher`, `createGuardedHttp2Connect` и `createGuardedProxyAgents` (там правило относится к цели туннеля, а не к самому прокси). `createSafeFetch` берёт правила из своего dispatcher (`createGuardedDispatcher` их записывает), так что проверка URL и коннектор не могут разойтись; dispatcher, собранный иначе, — исключение при создании. У голого `lookup` нет схемы и порта, поэтому `createGuardedLookup` на `allow` бросает исключение; так же поступают функции, которые только проверяют (`nonPublicUrlReason`, `nonPublicHostReason`, `nonPublicResolvedReason`, `isBlockedIp`), и `createSafeFetch`, если `allow` передан ему напрямую (он берёт правила из своего dispatcher): настройка, которую функция не может выполнить, — исключение, а не молча пропущенный параметр. Объект из другой копии пакета в том же процессе принимается и проверяется заново.
- **Ставьте правила на клиент собственных вызовов приложения, а не на клиент, который скачивает URL от пользователей.** Каждый редирект перепроверяется с правилами: редирект с разрешённого origin куда-либо ещё решает политика, а публичная страница, которая редиректит на разрешённый origin, пропускается — ровно так, как если бы пользователь прислал этот origin сам. На клиенте для пользовательских URL правило означает «пользователи могут достучаться до этого origin».
- **Старшинство:** правило перекрывает встроенные списки (`10.0.0.0/8`, `.internal`: для этого оно и нужно) и `allowedPorts`, но никогда — собственные настройки `extraBlocked*` того же клиента: это явное «никогда» оператора, поэтому правило, которое они покрывают, — исключение при создании, где названы правило, запись в том виде, как она написана, и выход (убрать правило или сузить запись). Молча отдать победу одной из сторон значило бы гадать.
- **Совпавшее правило решает всё для своего origin.** Встроенные списки, `extraBlocked*` и `allowedPorts` для него не смотрятся (порт правила пропускается только для этого origin); весь остальной трафик решается как без правил. Разрешений на заголовки правило не несёт: редирект между двумя разрешёнными origin всё так же срезает `authorization`, `cookie` и `sensitiveHeaders`.
- **Ошибки — при создании, а не на запросе:** неизвестный ключ (`adresses`), неверный origin, имя без `addresses`, литерал с ними, длина префикса 0, ненулевые биты хоста (`10.20.0.5/24`), диапазон или литерал с адресом, который не может быть целью (unspecified `0.0.0.0/8` и `::`, broadcast, multicast, link-local IPv6), диапазон или литерал, пересекающий IPv6-форму IPv4 (mapped, SIIT `::ffff:0:0:0/96`, NAT64 `64:ff9b::/96` и локальный `64:ff9b:1::/48`, 6to4 `2002::/16`, Teredo `2001::/32`, IPv4-compatible `::/96`, кроме `::1`), повтор origin или метки, метка с управляющими символами или невидимым форматированием (bidi, нулевая ширина), геттер или сеттер в поле правила или в адресе (правило — это данные, они читаются один раз), голый массив в `allow`; правило, которое запрещают `extraBlockedSubnets` (в том числе записанные как подсети IPv4-mapped или NAT64: они сравниваются как IPv4 внутри), `extraBlockedNameSuffixes` или `extraNat64Prefixes` того же клиента; в безопасном fetch — схема правила вне `allowedSchemes`. Сообщение называет правило по номеру и метке. `createAllowRules([])` допустимо и не пропускает ничего.
- **Метаданные облака — только точно:** диапазон, содержащий адрес из `CLOUD_METADATA_ENDPOINTS` (`169.254.0.0/16`), — ошибка создания; если он действительно нужен, напишите `169.254.169.254/32` (или литеральный origin). IPv6-формы, которые могут нести IPv4 метаданных (NAT64, 6to4, Teredo), запрещены целиком, так что адрес метаданных через них в правило не попадёт.
- **Внутренние имена и резолвер:** правило — про имена, которыми вы управляете, а c-ares (по умолчанию) не читает ни `/etc/hosts`, ни `search`-домены. Предпочитайте FQDN (`billing.ns.svc.cluster.local` — имя в запрещённой зоне `.local`, для этого правило и нужно); имя без точки обычно разрешается только с `resolver: 'system'` или своим `resolve` и тогда зависит от `resolv.conf`. Одно исключение, замеренное на c-ares 1.34 в Node 24.22: c-ares сам отвечает loopback на `localhost` и `*.localhost` (RFC 6761), поэтому правило для `http://localhost:8080` работает и с резолвером по умолчанию, а остальные записи `/etc/hosts` — нет. Замер в пользовательской сети Docker (Node 24.11, DNS Docker на `127.0.0.11`): имя сервиса без точки в стиле compose (`billing`) разрешилось и соединилось через правило и с c-ares, потому что DNS Docker отвечает на голое имя; короткое имя, которое достраивает только список `search` (`redis` при `search probe.test`, `ndots:5` — так устроен под в Kubernetes), с c-ares не разрешилось (`ENOTFOUND`) и соединилось с `resolver: 'system'`, а его FQDN соединилось с обоими. В Kubernetes пишите FQDN (`<сервис>.<namespace>.svc.cluster.local`); короткую форму `<сервис>.<namespace>.svc` проверка URL отвергает как встроенную зону.
- **Наблюдаемость:** `onAllowedByRule({ rule, scheme, target, port, address, via })` вызывается один раз на каждое пропущенное **TCP-соединение**, а не на запрос: keep-alive и http2-сессия переиспользуют пропущенное соединение без нового вызова, поэтому запросы считайте в своём клиенте (исключение в нём становится предупреждением `NET_GUARD_ON_ALLOWED_FAILED`, соединение идёт дальше); `netGuardStats().allowed` считает пропуски по меткам на весь процесс (наборы правил с одной и той же меткой, например две библиотеки в одном процессе, складываются в один счётчик; чтобы их различать, выбирайте разные метки); отказ по адресам правила имеет шаг `rule-address`; `BlockedDestinationError.rule` и `rule` в событии называют правило, в том числе при промахе (хост назван правилом с другой схемой или портом — самая частая ошибка настройки). `allow.match(url)` проверяет запрошенную сторону настроенного URL без DNS и возвращает метку или `null`.

Что правило пропускает и что отклоняет, измеряет и стенд: [repro/README.md](./repro/README.md), таблица «Allow rules».

### Выбор резолвера

| `resolver` | Как | Когда |
|---|---|---|
| `'c-ares'` (по умолчанию) | `dns.Resolver`: запросы — сокеты в цикле событий, поток libuv не занимается, таймаут отменяет запрос. Серверы — `dns.getServers()` (ваш `dns.setServers()` действует) | по умолчанию |
| `'system'` | `getaddrinfo` в пуле libuv под общим на процесс потолком на единицу меньше медленной квоты пула (`floor((UV_THREADPOOL_SIZE + 1) / 2) - 1`, не меньше 1: 4 → 1, 8 → 3; для N слотов задайте `UV_THREADPOOL_SIZE` = `2N + 1`), так что хоть один поток всегда остаётся остальному процессу. Лишние поиски ждут в очереди пакета (не в пуле) до `lookupTimeoutMs` и затем получают `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` («never started»); ждущих больше 1024 → тот же код сразу | имена из `/etc/hosts`, nsswitch, mDNS или `search`-доменов resolv.conf — **c-ares ничего из этого не читает**. Только для имён, которые вы контролируете: потолок выстраивает в очередь собственные поиски net-guard, и одно имя с молчащим DNS задерживает все остальные защищённые поиски (см. ниже) |
| настройка `resolve` | ваша функция | свой DNS, тесты без сети |

Почему это важно: таймаут вокруг `dns.lookup` отпускает *вызывающего*, но не поток — `getaddrinfo` работает ещё секунды, а libuv отдаёт ему не больше половины пула. В эту же очередь встаёт разрешение имён всего процесса: драйвер БД, Redis, клиент облака. Файловый ввод-вывод и `crypto` не страдают (у них своя квота).

Замер 2026-12-07 (UTC) на net-guard 0.10.0 (этот checkout после `pnpm build`), три прогона `NET_GUARD_BENCH_IMAGE=node:24.11.0-alpine sh scripts/bench-dns-docker.sh`: Node.js 24.11.0 на Alpine Linux (musl), контейнер без сети, Docker Desktop 29.9.3 на macOS 27.0.1, Apple M4. Образа скрипта по умолчанию, `node:24-bookworm-slim` (glibc), локально не было, и для этого прогона его не скачивали, так что это числа для musl. DNS — сервер на 127.0.0.1, который никогда не отвечает, кроме одного законного имени, `good.example` (строки соседей ниже), таймаут 1 с (`lookupTimeoutMs: 1000` у net-guard), `UV_THREADPOOL_SIZE` по умолчанию (4, значит потолок `'system'` — 1); каждая точка — отдельный процесс. После того как зависшие поиски получили отказ, скрипт замеряет посторонний `dns.lookup('localhost')` в том же процессе. Базовая линия — то, что net-guard заменяет: обычный `dns.lookup` за тем же таймаутом 1 с, который отпускает вызывающего, но не поток libuv. В каждой ячейке — разброс по трём прогонам:

| зависших поисков | базовая линия: `dns.lookup` + таймаут 1 с | через net-guard, c-ares (по умолчанию) | через net-guard, `resolver: 'system'` |
|---|---|---|---|
| 0 | 12–14 мс | 12 мс | 9–13 мс |
| 1 | 6–9 мс | 12–13 мс | 6–8 мс |
| 2 | **3814–3815 мс** | 11–16 мс | 6–7 мс |
| 4 | **8811–8835 мс** | 12–15 мс | 6–7 мс |

Каждый зависший поиск получил отказ через 1002–1012 мс: `ETIMEOUT` в столбцах базовой линии и c-ares; при `resolver: 'system'` первый получил `ETIMEOUT`, а стоявшие за ним — `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY`, потому что слота так и не дождались. Базовая линия показывает, почему таймаута мало: libuv отдаёт `getaddrinfo` не больше половины пула (2 потока из 4), поэтому один брошенный поиск место оставляет, а два занимают все слоты, и посторонний `localhost` ждал, пока зависшие вызовы вернутся сами, — примерно через 5 с после их старта (при четырёх — два захода по два, около 10 с). Оба столбца net-guard остаются в миллисекундах по разным причинам: c-ares пулом не пользуется вовсе, а `resolver: 'system'` пускает в пул не больше одного `getaddrinfo` (`netGuardStats().systemLookups` в момент замера показывал `inFlight: 1, waiting: 0` при 1, 2 и 4 зависших: один вызов всё ещё держал один поток после ухода вызывающего, а потолок не пустил остальные). Разница в несколько миллисекунд между ячейками — шум от прогона к прогону.

Цену потолка `'system'` платят собственные поиски net-guard. Строки `neighbour` сначала ищут одно молчащее имя, затем `good.example` через **тот же** защищённый lookup — через 100 мс (пока молчащее ещё ждёт) и через 1,2 с (когда его вызывающий уже получил таймаут); те же три прогона:

| поиск | молчащее имя | `good.example` через 100 мс | `good.example` через 1,2 с |
|---|---|---|---|
| базовая линия: `dns.lookup` + таймаут 1 с | `ETIMEOUT` через 1002–1007 мс | ответ за 4–5 мс | ответ за 2–3 мс |
| через net-guard, c-ares (по умолчанию) | `ETIMEOUT` через 1003–1012 мс | ответ за 1–2 мс | ответ за 2–3 мс |
| через net-guard, `resolver: 'system'` | `ETIMEOUT` через 1010–1012 мс | **`ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` через 1001–1012 мс** | **`ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` через 1003–1010 мс** |

Слот, который бережёт остальной процесс, занят, пока `getaddrinfo` не сдастся на молчащем имени (musl повторяет запросы несколько секунд), и каждый защищённый поиск в очереди за ним получает отказ — даже после ухода первого вызывающего. Базовая линия отвечает соседу, потому что у libuv для него ещё есть второй слот, — ровно его и отнимают два брошенных поиска в таблице выше. С c-ares законное имя — отдельный запрос. Поэтому `'system'` — только для имён, которые вы контролируете, или увеличьте `UV_THREADPOOL_SIZE` (8 потоков → 3 слота), а URL от пользователей резолвьте через c-ares.

Воспроизведение: `pnpm build && NET_GUARD_BENCH_IMAGE=node:24.11.0-alpine sh scripts/bench-dns-docker.sh` (нужен docker; без переменной скрипт берёт `node:24-bookworm-slim`). Строки базовой линии помечены `baseline` и сборки не требуют. Код 1 — посторонний поиск ждал дольше 500 мс хоть в одной точке через net-guard или сосед через c-ares не ответил за 500 мс; необязательный аргумент, каталог `dist` другой сборки, добавляет её строки с меткой `before`. Все релизы в npm (с 0.7.2) разрешают имена так; с 0.7.0 при `resolver: 'system'` лишние поиски ждут в очереди пакета, а не получают отказ сразу.

- c-ares: один резолвер на поиск (отмена у c-ares снимает все запросы резолвера); завершённые переиспользуются.
- `resolver: 'system'`: слот освобождается на **настоящем** ответе `getaddrinfo`, а не на таймауте. Счётчик потолка общий для всех копий пакета в процессе (ключ в `globalThis`).
- `nonPublicResolvedReason` по умолчанию тоже идёт через c-ares (`resolver` в настройках); `lookup`, переданный вторым аргументом, отменить нельзя — таймаут его только отпускает.
- `netGuardStats().systemLookups` → `{ inFlight, limit, waiting, refused }`: сколько вызовов `getaddrinfo` сейчас в пуле (в том числе тех, от которых вызывающий уже ушёл), сколько ждут слота, скольким отказано. Ставьте алерт на рост `refused` и долгий `waiting` больше 0: потолок — цена быстроты остального процесса, и потолок 1 — это то, что позволяет пул по умолчанию из 4 потоков (2 заняли бы всю медленную квоту — строка 3,8 с в базовой линии выше). Задавайте `UV_THREADPOOL_SIZE` в окружении процесса. libuv читает его один раз, при первом использовании пула, и net-guard тоже один раз — при первом системном поиске (`getaddrinfo` сам использует пул) — и запоминает потолок; `netGuardStats()` до этого показывает, что дало бы окружение. Замер на Node 24.22.1 с восемью одинаковыми задачами пула: значение, заданное в коде в теле ESM-точки входа (после того как её импорты, и этот пакет тоже, уже выполнились), подействовало (8 потоков), значит, читать его при загрузке пакета было бы неверно; то же присваивание после одного `fs.readFile` не подействовало (4 потока), значит, чтение на каждом поиске, как до 0.11.0, поднимало потолок, не увеличив пул. Что остаётся невидимым: пул запустила другая работа, а переменную изменили после этого, до первого системного поиска. Предупреждения при старте нет: потолок 1 — задокументированное значение по умолчанию, а предупреждение на правильной настройке приучило бы его игнорировать.

### Аудит и метрики

```ts
const onBlocked: OnBlocked = (event) => console.warn('blocked', event.stage, event.target, event.reason);

// Your own internal networks and zones on top of the built-in lists (they can only narrow).
const policy = {
  extraBlockedSubnets: ['10.200.0.0/16', '2a02:6b8:c00::/40'],
  extraBlockedNameSuffixes: ['corp.example'],
  onBlocked,
};
```

- `onBlocked(event)` — на каждый отказ у lookup, агентов, коннектора, http2, прокси и безопасного fetch: `{ stage, target, reason, address, rule }`. Исключение хука отказ не отменяет; оно становится предупреждением процесса.
- `onAllowedByRule(event)` — на каждое новое TCP-соединение, которое пропустило [разрешающее правило](#разрешающие-правила), а не на каждый запрос (keep-alive и http2-сессии его переиспользуют): `{ rule, scheme, target, port, address, via }`. Для журнала оператора; исключение хука решение не меняет, оно становится предупреждением `NET_GUARD_ON_ALLOWED_FAILED`.
- `netGuardStats()` → `{ blocked: { [stage]: count }, allowed: { [метка правила]: count }, systemLookups: { inFlight, limit, waiting, refused } }`. Ключи `allowed` берутся только из `createAllowRules`, поэтому их число ограничено вашими правилами, а не трафиком.
- `BlockedDestinationError` — `code` `ERR_NET_GUARD_BLOCKED_DESTINATION`, `hostname`, `reason`, `address` (непубличный ответ DNS, если был), `stage` (`BLOCK_STAGE`: `host`, `address`, `empty-answer`, `port`, `scheme`, `userinfo`, `socket-path`, `rule-address`), `rule` (разрешающее правило, к которому относится отказ: то, вне адресов которого оказался ответ, или то, что называет тот же хост с другой схемой или портом; иначе `undefined`). Совместима с `NodeJS.ErrnoException`, поэтому сокеты и HTTP-клиенты отдают её в `'error'` как есть.
- **Не показывайте сообщение и `reason` тому, кто прислал URL.** В них назван ответ DNS (`name "hooks.example" resolves to the non-public address 10.1.2.3`), и, показав их, например на экране «проверка вебхука не прошла», вы сообщаете, что отвечает ваш внутренний DNS. Отвечайте общим «адрес назначения не разрешён», а подробности пишите в лог (`onBlocked` или `stage`, `hostname` и `address` ошибки).
- Константы: `NET_GUARD_ERROR_CODE`, `NET_GUARD_DEFAULTS` (`lookupTimeoutMs` 10 000, `allowedPorts` `[80, 443]`, `allowedSchemes`, `maxRedirects` 5, `maxResponseBytes` 10 МиБ, `fetchTimeoutMs` 30 000), `DNS_RESOLVER`, `BLOCK_STAGE`, списки выше.

## Производительность

Замер `bench/capacity.cjs` (`pnpm build && node bench/capacity.cjs`; сеть не нужна, резолвер подставной) 2026-12-07 (UTC) на net-guard 0.10.0: Node.js 24.22.1, Apple M4, одно ядро, три прогона скрипта, в каждом по пять раундов на замер. В ячейках — медиана трёх медиан прогонов, в скобках — разброс всех пятнадцати раундов:

| проверка | встроенная политика | с доп. подсетями и зонами |
|---|---|---|
| `isBlockedIp` | 1.01 мкс (1.00–1.08), 0.99 млн/с | 2.06 мкс (2.04–2.18), 0.49 млн/с |
| `nonPublicHostReason` | 0.55 мкс (0.54–0.56), 1.82 млн/с | 1.81 мкс (1.78–1.92), 0.55 млн/с |
| `nonPublicResolvedReason`, 3 адреса | 3.07 мкс (3.03–3.21) | 3.67 мкс (3.62–3.75) |
| `createGuardedLookup` поверх резолвера | — | +1.51 мкс к резолверу (1.00–1.61; 13.46 против 11.93) |

Последняя строка — разница между защищённым lookup и тем же подставным резолвером без проверки, взятая в каждом раунде (они идут вперемежку), затем медиана пятнадцати разниц; один проход на ноутбуке гуляет на несколько микросекунд. Подставной резолвер отвечает через `setImmediate`, и это большая часть из 11.9 мкс.

Не замерялся сам DNS-запрос. С резолвером c-ares по умолчанию каждое новое соединение к имени шлёт запросы A и AAAA на серверы из `resolv.conf` (`dns.getServers()`), мимо nscd, если он на машине есть; за кэширующей заглушкой (systemd-resolved на `127.0.0.53`, CoreDNS в кластере) ответы берутся из её кэша так же, как для `getaddrinfo`. Это стоит столько, сколько стоит ваш DNS-сервер (миллисекунды, если он не отвечает из кэша), а не микросекунды.

- Агент платит за проверку только на **новом** соединении (keep-alive переиспользует проверенное): микросекунды против миллисекунд DNS и TCP.
- Функции без созданного заранее объекта разбирают настройки на каждом вызове: с дополнительными списками вызов в 2–4 раза дороже. Это сознательно (кэш по объекту настроек не увидел бы правки массива после первого вызова) и заметно только на горячем пути с сотнями тысяч проверок в секунду — там создайте `createGuardedLookup` или агенты один раз.

## Гарантии и ограничения

- **Проверка — в момент соединения:** с агентами, коннектором, dispatcher и http2 клиент соединяется только с одобренным адресом, на каждом новом соединении (keep-alive переиспользует уже проверенное). Цена — микросекунды на новое соединение (`isBlockedIp` ≈ 1.0 мкс, `nonPublicHostReason` ≈ 0.55 мкс на ядре ноутбука, больше со своими правилами) — ничто рядом с DNS и TCP.
- **Строковые проверки сами по себе DNS-ребиндинг не закрывают** — `nonPublicResolvedReason` разрешает имя отдельно от вашего клиента. Это ранняя проверка ввода (отклонить поле формы), а не единственная защита.
- **Проверено против настоящих серверов на loopback:** `http.Agent`, undici 7 и 8 (коннектор, dispatcher, fetch), настоящий `CONNECT`-прокси (ровно один `CONNECT 93.184.216.34:80` на разрешённую цель и ни одного на запрещённые), h2c-сервер (ноль TCP-соединений на отказ) и разрешающие правила через каждый клиент против серверов на `127.0.0.1` и `::1` с одним и тем же номером порта (отказ — это ноль соединений у сервера, до которого дошло бы непроверенное соединение). Батарея обходов SSRF (десятичные, восьмеричные и шестнадцатеричные формы, mapped и compatible IPv6, NAT64, 6to4, Teredo, `localhost.`, percent-encoding и полноширинные цифры, службы метаданных, ребиндинг, смешанные ответы DNS, недоступный DNS) прошла в контейнере без сети через агент, безопасный fetch, axios и http2 на Node 24 и 26: ни один запрос не дошёл до сервера на loopback.
- **Не проверялось:** внешний корпоративный прокси; версии got, кроме 16.2.0 и 13.0.0, и axios, кроме 1.21.1. Настоящий axios 1.21.1 работает в юнит-тестах (`src/guarded-axios.spec.ts`, devDependency) и в стенде [`repro/ssrf-compare`](./repro/README.md) (`createGuardedAxios` остановил все десять векторов-URL, а строку `HTTP_PROXY` — потому, что закрепляет `proxy: false`); настоящий got — только в матрице потребителей (got — только ESM, а тесты — CommonJS).
- **c-ares не читает `/etc/hosts`, nsswitch, mDNS и `search`-домены:** если вы на них опираетесь, выберите `resolver: 'system'` или свой `resolve`. В Kubernetes это значит, что короткие имена сервисов (`billing`, `billing.prod`) резолвером по умолчанию не разрешаются, а FQDN — разрешается; в сети Docker голое имя сервиса разрешается (на него отвечает DNS Docker); замер — в [Разрешающих правилах](#разрешающие-правила).
- **`resolver: 'system'` выстраивает в очередь собственные поиски net-guard:** при пуле по умолчанию потолок — один `getaddrinfo`, а слот освобождается только настоящим ответом, поэтому одно имя с молчащим DNS (атакующий может такое завести) задерживает все остальные защищённые поиски процесса, пока `getaddrinfo` не сдастся; они получают `ERR_NET_GUARD_SYSTEM_LOOKUP_BUSY` через `lookupTimeoutMs` (замер — в [Выборе резолвера](#выбор-резолвера)). Берите его только для имён, которые вы контролируете, увеличьте `UV_THREADPOOL_SIZE` или оставьте c-ares для URL от пользователей.
- **Разрешающие правила — точные origin, привязанные к адресам.** Без масок, без «любое имя, которое разрешается в этот диапазон», без колбэка; для этого у `guarded-fetch` (`allowedHosts`), `request-filtering-agent` (`filter`) и `@atproto-labs/fetch-node` (`checkUrl`) есть свои механизмы. Разрешающее правило на клиенте, который скачивает и пользовательские URL, открывает пользователям этот origin, в том числе через редиректы.
- **Свои заголовки с секретами:** безопасный `fetch` срезает `authorization`, `cookie`, `proxy-authorization` и `host` при редиректе на другой origin; любой другой заголовок с секретом (API-ключ) уйдёт туда же, если не перечислить его в `sensitiveHeaders`.
- **За `CONNECT`-прокси прокси получает проверенный IP, а не имя:** правила прокси по именам хостов не совпадут, а внешние имена приложение должно уметь разрешать само.
- **Только те клиенты, в которые его подключили:** глобальный `fetch` без `dispatcher`, `http.globalAgent`, встроенная поддержка прокси в Node (`NODE_USE_ENV_PROXY`, Node 24.5+) для глобального агента, `tls.connect`, библиотека со своими сокетами или дочерний процесс не проверяются. Защищённые агенты отвергают настройку прокси Node на уровне агента (`proxyEnv`) при создании; для прокси берите `createGuardedProxyAgents`.
- **Зрелость:** пакет новый (публичен с 2026-11-21), сопровождающий один, версия до 1.0; стенд, тесты и [политика безопасности](./SECURITY.md) — способ проверить его самому и сообщить о найденном.
- **Функции без созданного заранее объекта разбирают настройки на каждом вызове** (в 2–4 раза медленнее со своими правилами); на горячем пути создайте lookup или агенты один раз.
- **Тексты:** причины отказов и сообщения ошибок — по-английски. Коды (`code`, `stage`), константы и контракт `null`/не `null` стабильны; разбирать тексты не нужно, а показывать их тому, кто прислал URL, нельзя: в них разрешённый адрес (см. [Аудит и метрики](#аудит-и-метрики)).

## Поведение при отказах

При сомнении — отказ: «не смогли определить» значит «нельзя»:

- неразборный адрес или хост, ошибка резолвера, таймаут, пустой ответ DNS → отказ;
- ответ DNS, в котором **один** непубличный адрес среди публичных → отказ (и при happy eyeballs);
- IPv6-адрес вне `2000::/3` (в том числе нераспределённое пространство IANA) → отказ;
- пустой список `allowedPorts`/`allowedSchemes`, неверная подсеть или зона, нецелый потолок, `agent.connect` или `socketPath` в настройках клиента → исключение при создании, а не «без ограничений»; `path`, `socketPath` или `socket` в настройках сессии http2 → исключение из вызова connect;
- неверное разрешающее правило, правило, которое запрещают собственные настройки `extraBlocked*` того же клиента, или голый массив в `allow` → исключение при создании; `createAllowRules([])` не пропускает ничего;
- ответ DNS для разрешённого имени, в котором **один** адрес вне адресов правила → отказ (`rule-address`), без отката к встроенной политике;
- безопасный fetch без dispatcher или с dispatcher, созданным не `createGuardedDispatcher`, → исключение при создании; настройка-список политики, которая не список строк, → исключение с именем настройки; реализация, скрывающая редиректы (`opaqueredirect`), → `TypeError`, а не пустой ответ.

## Совместимость

| | Поддерживается и проверено |
|---|---|
| Node.js | ≥ 24 (батарея обходов — ещё и на Node 26) |
| undici | 7.10.0, последняя 7, 8.0.0, последняя 8 (матрица потребителей) |
| TypeScript (потребитель) | 6.0 и 7 на собранном пакете (ESM); сам пакет собирается 5.9 |
| Клиенты | `node:http`, `node:https`, `node:http2`, undici, глобальный `fetch` (с dispatcher из undici 7 на Node 24, 7 или 8 на Node 26); axios 1.21.1, got 16.2.0 и 13.0.0 (матрица потребителей, типы и выполнение) |

## Проверка и разработка

```sh
pnpm install
pnpm run typecheck       # src and examples/
pnpm run lint            # biome
pnpm test                # jest in groups; no network and no docker needed
pnpm run test:consumers  # the packed tarball with undici 7/8, axios and got 16/13; needs the npm registry or a warm store
pnpm run build
pnpm run bench:dns       # optional: the DNS starvation measurement, needs docker
```

`pnpm test` гоняет набор через `jest-groups` (группы не больше 300 тестов, не больше 2 воркеров, одна группа за другой) и падает, если хоть один тест пропущен. Всё идёт на loopback: серверы HTTP, h2c и `CONNECT`, подставной DNS-сервер для c-ares, дифференциальная сверка разборщика IPv6 с `net.isIPv6`/`BlockList` (20 000 записей с фиксированным сидом) и `isBlockedIp` с `node:net` `BlockList`, собранным из тех же списков подсетей (40 000 случайных адресов и границы каждой подсети; это проверка сопоставления, а не выбора подсетей), корпус форм хоста (замер на libcurl: `2130706433`, `0x7f.1`, `0177.0.0.1`, `[::ffff:127.0.0.1]` доставляют запрос на loopback). Каждая правка проверена мутацией по числу упавших тестов; подробности по версиям — в [CHANGELOG](./CHANGELOG.md). Бенчмарки — в [`bench/`](./bench) (`pnpm build && node bench/capacity.cjs`).

## Безопасность

Об уязвимостях сообщайте закрыто, как описано в [SECURITY.md](./SECURITY.md); пожалуйста, не открывайте публичный issue с обходом.

## Лицензия

[MIT](./LICENSE) © 2026 Hoshino Tatsuya
