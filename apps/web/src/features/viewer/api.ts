import { pagePassesSchema, pageViewerSchema } from '@auditoria-rf/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api';

export const viewerKeys = {
  public: (institutionId: number) => ['public', 'institutions', institutionId, 'pages'] as const,
  // Dentro do prefixo da inspeção: validar um achado atualiza o visualizador junto.
  collection: (collectionId: number, institutionId: number) =>
    ['inspection', collectionId, institutionId, 'pages'] as const,
};

/** Páginas da coleta publicada, só com os achados confirmados (visão pública). */
export const usePublicPages = (institutionId: number) =>
  useQuery({
    queryKey: viewerKeys.public(institutionId),
    queryFn: () =>
      apiRequest(`/public/institutions/${institutionId}/pages`, { schema: pageViewerSchema }),
  });

/** Páginas de um portal numa coleta, com todos os achados (auditor). */
export const useCollectionPages = (collectionId: number, institutionId: number) =>
  useQuery({
    queryKey: viewerKeys.collection(collectionId, institutionId),
    queryFn: () =>
      apiRequest(`/collections/${collectionId}/institutions/${institutionId}/pages`, {
        schema: pageViewerSchema,
      }),
  });

/** Regras em que a página passou; só busca quando o auditor abre a lista. */
export const usePagePasses = (passesUrl: string | null, enabled: boolean) =>
  useQuery({
    queryKey: ['pages', 'passes', passesUrl] as const,
    queryFn: () => apiRequest(passesUrl!.replace(/^\/api\/v1/, ''), { schema: pagePassesSchema }),
    enabled: enabled && !!passesUrl,
    staleTime: Infinity,
  });
