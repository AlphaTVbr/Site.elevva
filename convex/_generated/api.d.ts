/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as arremates from "../arremates.js";
import type * as auth from "../auth.js";
import type * as avisos from "../avisos.js";
import type * as avisosFila from "../avisosFila.js";
import type * as crons from "../crons.js";
import type * as dev from "../dev.js";
import type * as equipe from "../equipe.js";
import type * as etiqueta from "../etiqueta.js";
import type * as frete from "../frete.js";
import type * as http from "../http.js";
import type * as ia from "../ia.js";
import type * as lib_acesso from "../lib/acesso.js";
import type * as lib_base from "../lib/base.js";
import type * as lib_doc from "../lib/doc.js";
import type * as lib_ia from "../lib/ia.js";
import type * as lib_iaGemini from "../lib/iaGemini.js";
import type * as lib_iaPainel from "../lib/iaPainel.js";
import type * as lib_iaPrepara from "../lib/iaPrepara.js";
import type * as lib_iaPrompt from "../lib/iaPrompt.js";
import type * as lib_iaPedidos from "../lib/iaPedidos.js";
import type * as lib_imagens from "../lib/imagens.js";
import type * as lib_regras from "../lib/regras.js";
import type * as lib_vendas from "../lib/vendas.js";
import type * as loja from "../loja.js";
import type * as migracao from "../migracao.js";
import type * as pedidos from "../pedidos.js";
import type * as relatorios from "../relatorios.js";
import type * as rifinha from "../rifinha.js";
import type * as rotinas from "../rotinas.js";
import type * as sorteio from "../sorteio.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  arremates: typeof arremates;
  auth: typeof auth;
  avisos: typeof avisos;
  avisosFila: typeof avisosFila;
  crons: typeof crons;
  dev: typeof dev;
  equipe: typeof equipe;
  etiqueta: typeof etiqueta;
  frete: typeof frete;
  http: typeof http;
  ia: typeof ia;
  "lib/acesso": typeof lib_acesso;
  "lib/base": typeof lib_base;
  "lib/doc": typeof lib_doc;
  "lib/ia": typeof lib_ia;
  "lib/iaGemini": typeof lib_iaGemini;
  "lib/iaPainel": typeof lib_iaPainel;
  "lib/iaPrepara": typeof lib_iaPrepara;
  "lib/iaPrompt": typeof lib_iaPrompt;
  "lib/iaPedidos": typeof lib_iaPedidos;
  "lib/imagens": typeof lib_imagens;
  "lib/regras": typeof lib_regras;
  "lib/vendas": typeof lib_vendas;
  loja: typeof loja;
  migracao: typeof migracao;
  pedidos: typeof pedidos;
  relatorios: typeof relatorios;
  rifinha: typeof rifinha;
  rotinas: typeof rotinas;
  sorteio: typeof sorteio;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
};
