import type { Instrumentation } from "next"

export const onRequestError: Instrumentation.onRequestError = (_error, _request, context) => {
  // routePath est le modèle Next.js (ex. /sign/[id]), pas l’URL ni ses paramètres.
  console.error("[incident-serveur]", { route: context.routePath, type: context.routeType })
}
