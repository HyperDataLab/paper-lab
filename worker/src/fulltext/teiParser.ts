import { DOMParser } from 'linkedom/worker';
import { SaxesParser } from 'saxes';
import type { XmlParser } from '../../../src/core/grobid/parseTei';

export const teiParser: XmlParser = {
  parseFromString(xml) {
    // Linkedom recovers mismatched or unclosed tags. A partial response must never become a published paper.
    new SaxesParser({ xmlns: true }).write(xml).close();
    return new DOMParser().parseFromString(xml, 'text/xml') as unknown as Document;
  },
};
