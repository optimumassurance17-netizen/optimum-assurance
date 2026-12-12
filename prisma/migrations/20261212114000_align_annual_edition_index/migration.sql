-- PostgreSQL tronque à 63 octets le nom original de l’index.
-- Les bases créées par db push peuvent déjà avoir le nom canonique de Prisma.
DO $$
BEGIN
  IF to_regclass('"DecennaleAnnualEdition_year_needsReview_sentAt_nextAttemptA_idx"') IS NULL THEN
    ALTER INDEX "DecennaleAnnualEdition_year_needsReview_sentAt_nextAttemptAt_id"
      RENAME TO "DecennaleAnnualEdition_year_needsReview_sentAt_nextAttemptA_idx";
  END IF;
END
$$;
