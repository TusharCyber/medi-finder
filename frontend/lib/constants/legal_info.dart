class DatasetAttribution {
  final String name;
  final String publisher;
  final String? sourceUrl;
  final String? licenseSummary;
  final String notice;

  const DatasetAttribution({
    required this.name,
    required this.publisher,
    this.sourceUrl,
    this.licenseSummary,
    required this.notice,
  });
}

class LegalInfo {
  static const String appName = 'MediFind & Remind';
  static const String appVersion = '1.2.0';
  static const String ownerName = 'medified-reminder';
  static const String copyrightNotice =
      '© 2026 medified-reminder. All rights reserved.';
  static const String supportEmail = 'medifindsupport@gmail.com';
  static const String medicalDisclaimer =
      'For pharmacy discovery and medication reminder reference only. Do not rely on this app or its medicine catalogue to make medical care decisions. Always consult a qualified healthcare professional.';
  static const String shortDisclaimer =
      'For pharmacy discovery and reminder reference only. Always consult a qualified healthcare professional.';

  /// Third-party datasets and map services referenced in this repository
  /// (catalogue importer formats in backend/scripts/import-medicines.js and OSM map tiles/geocoding).
  /// MediFind & Remind claims no copyright or official endorsement over third-party datasets.
  static const List<DatasetAttribution> dataAttributions = [
    DatasetAttribution(
      name: 'OpenStreetMap & Nominatim',
      publisher: '© OpenStreetMap contributors',
      sourceUrl: 'https://www.openstreetmap.org/copyright',
      licenseSummary: 'ODbL (map & Nominatim data) / CC-BY-SA (map tiles)',
      notice:
          'Map data © OpenStreetMap contributors, licensed under the Open Database License (ODbL). '
          'Standard OpenStreetMap map tiles are licensed under CC-BY-SA. '
          'See https://www.openstreetmap.org/copyright for full terms.',
    ),
    DatasetAttribution(
      name: 'European Medicines Agency (EMA) Catalogue',
      publisher: 'European Medicines Agency',
      sourceUrl: 'https://www.ema.europa.eu/en/medicines',
      licenseSummary: 'EMA public reuse notice (accessed December 2026)',
      notice:
          'Supported EU medicines catalogue import format (EMA). '
          'Source: https://www.ema.europa.eu/en/medicines (accessed December 2026). '
          'No EMA logo is used and no EMA endorsement is implied.',
    ),
    DatasetAttribution(
      name: 'NRCeS Common Drug Codes for India (CDCI)',
      publisher: 'National Resource Centre for EHR Standards (NRCeS) / C-DAC',
      licenseSummary: 'NRCES_CDCI format reference',
      notice:
          'Supported Indian drug catalogue import format (NRCES_CDCI; not pre-seeded in the 31-item starter seed). '
          'Terminology and codes remain the property of their respective publisher.',
    ),
    DatasetAttribution(
      name: 'openFDA National Drug Code (NDC) Directory',
      publisher: 'U.S. Food and Drug Administration (openFDA)',
      sourceUrl: 'https://open.fda.gov/apis/drug/ndc/',
      licenseSummary: 'OPENFDA_NDC format reference',
      notice:
          'Supported catalogue import format (OPENFDA_NDC; not pre-seeded in the starter seed). '
          'Public openFDA data is provided as-is without FDA endorsement.',
    ),
    DatasetAttribution(
      name: 'NLM RxNorm Terminology',
      publisher: 'U.S. National Library of Medicine (NLM)',
      sourceUrl: 'https://www.nlm.nih.gov/research/umls/rxnorm/',
      licenseSummary: 'RXNORM format reference',
      notice:
          'Supported catalogue import format (RXNORM; not pre-seeded in the starter seed). '
          'Third-party NLM RxNorm/UMLS licensing and attribution terms apply to imported data.',
    ),
    DatasetAttribution(
      name: 'WHO Model List of Essential Medicines (EML)',
      publisher: 'World Health Organization (WHO)',
      sourceUrl: 'https://www.who.int/groups/expert-committee-on-selection-and-use-of-essential-medicines/essential-medicines-lists',
      licenseSummary: 'WHO_EML unimported format reference (commercial licensing review required)',
      notice:
          'Referenced only as an unimported catalogue parser format (WHO_EML) in import-medicines.js; '
          'no WHO EML dataset is bundled or pre-seeded. Commercial use or redistribution requires '
          'clearing World Health Organization licensing/permission terms prior to import.',
    ),
  ];
}
