export const headerAndCitationsTei = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc>
      <titleStmt><title>Synthetic study</title></titleStmt><sourceDesc><biblStruct><analytic>
      <author><persName><forename>A</forename><surname>One</surname></persName><persName><forename>B</forename><surname>Two</surname></persName></author>
      </analytic><monogr><imprint><date when="2024-01-02"/></imprint></monogr><idno type="arXiv">arXiv:1234.56789v2[cs.CL]</idno></biblStruct></sourceDesc>
      </fileDesc></teiHeader><text><body><p><s coords="2,1,2,3,4">See <ref type="bibr" target="#b0">[1]</ref>.</s></p></body>
      <back><listBibl><biblStruct xml:id="b0"><analytic><title>Prior work</title><author><persName><surname>Three</surname></persName></author></analytic>
      <monogr><title>Journal</title><imprint><date when="2020"/></imprint></monogr><idno type="DOI">10.1234/example</idno><note type="raw_reference">Synthetic reference.</note></biblStruct></listBibl></back></text></TEI>`;

export const structuredReferenceTei =
  '<TEI><text><back><listBibl><biblStruct xml:id="b"><analytic><title>Study</title></analytic><monogr><title>Venue</title><imprint><publisher>AAAI Press</publisher></imprint></monogr><note>Proceedings</note></biblStruct></listBibl></back></text></TEI>';

export const referenceDatesTei = `<TEI><text><back><listBibl>
      <biblStruct xml:id="title"><monogr><title>Conference, 2025a</title><imprint/></monogr></biblStruct>
      <biblStruct xml:id="imprint"><monogr><imprint>Published in 2023</imprint></monogr></biblStruct>
      <biblStruct xml:id="ids"><monogr><imprint><biblScope unit="volume">2021</biblScope><biblScope unit="page">2019</biblScope></imprint></monogr><idno type="DOI">10.1234/2025.2020</idno><note>https://example.org/2024 arXiv:2022.12345 doi:10.1234/2018.123</note></biblStruct>
      <biblStruct xml:id="date"><monogr><title>Meeting 2025b</title><imprint><date when="2020-01-01"/></imprint></monogr></biblStruct>
      </listBibl></back></text></TEI>`;

export const authorNamesTei = `<TEI><teiHeader><fileDesc><sourceDesc><biblStruct><analytic>
      <author><persName><forename type="first">Ann</forename><surname>One</surname><forename type="first">Bo</forename><surname>Two</surname></persName></author>
      <author><persName><forename>Cam Dee</forename><surname>Three Four</surname></persName></author>
      <author><persName><forename>Ed</forename><surname>Five</surname><surname>Six</surname></persName></author>
      </analytic></biblStruct></sourceDesc></fileDesc></teiHeader><text><back><listBibl>
      <biblStruct xml:id="b"><analytic><author><orgName>AAAI</orgName></author></analytic></biblStruct>
      </listBibl></back></text></TEI>`;

export const numberingTei = (
  last: number,
) => `<TEI><text><body><p><s>Markers <ref type="bibr">[1]</ref> and <ref type="bibr">[${last}]</ref>.</s></p>
    <figure><label>Fig. 1</label></figure><figure><head>Fig. ${last} Example</head></figure>
    <figure type="table"><label>Table 1</label></figure><figure type="table"><head>Table ${last} Example</head></figure>
    </body><back><listBibl><biblStruct xml:id="b1"><label>[1]</label></biblStruct>
    <biblStruct xml:id="b2"><label>[${last}]</label></biblStruct></listBibl></back></text></TEI>`;
