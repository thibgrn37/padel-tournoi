// Parties du PDF à exporter (séparé de pdf.ts pour ne charger jsPDF qu'au moment de l'export).
export interface OptionsPdf {
  infos: boolean;
  inscrits: boolean;
  poules: boolean;
  tableaux: boolean;
  planning: boolean;
  convocations: boolean;
  feuilles: boolean;
  classement: boolean;
  tirages: boolean;
  /** Couleurs et typographie de la charte BØ (titres, en-têtes de tableaux, logo). */
  charte: boolean;
  /** Convocation : minutes avant le match. */
  avanceConvocation: number;
}

export const OPTIONS_PDF_DEFAUT: OptionsPdf = {
  infos: true, inscrits: true, poules: true, tableaux: true, planning: true, convocations: true,
  feuilles: true, classement: true, tirages: false, charte: true, avanceConvocation: 30,
};

