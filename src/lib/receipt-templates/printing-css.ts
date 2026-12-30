/**
 * kh-pos web's public/printing.css, the stylesheet of its receipt templates (copied as it is; the Google Fonts @imports
 * are left out: a receipt printed offline must not wait for them, and the tablet has its own Khmer font).
 */
export const PRINTING_CSS = `
@media print {
  html,
  body {
    height: initial !important;
    overflow: initial !important;
    margin: 0;
    font-size: 13px !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  @page {
    margin: 0;
    image-rendering: high-quality;
    text-rendering: high-quality;
    shape-rendering: high-quality;
  }
  .pagebreak {
    clear: both;
    page-break-before: always;
    break-before: page;
  }
}

.noto-sans-khmer {
  font-family: "Noto Sans Khmer", sans-serif;
  font-optical-sizing: auto;
  font-style: normal;
  font-variation-settings: "width" 100;
}

.info-grid {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  gap: 1;
}

.info-block-left {
  display: flex;
  flex-direction: column;
  align-items: start;
}

.display {
  display: flex;
  flex-direction: row;
  align-items: center;
  width: 100%;
}

.display > div:nth-child(1) {
  flex: 0 0 auto;
  max-width: 45%;
  text-align: left;
  text-wrap: nowrap;
}

.display > div:nth-child(2) {
  flex: 0 0 auto;
  margin-left: 0.25rem;
  margin-right: 0.25rem;
}

.display > div:nth-child(3) {
  text-align: end;
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: break-word;
  word-break: break-word;
}

.display-right {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: end;
}

.display-right > div:nth-child(1) {
  width: 25px;
  text-align: left;
}

.display-right > div:nth-child(2) {
  margin-left: 0.5rem;
  margin-right: 0.5rem;
}

.display-right > div:nth-child(3) {
  text-align: end;
  max-width: 100px;
  overflow: hidden;
  text-wrap: nowrap;
  text-overflow: ellipsis;
  width: 90px;
}

.print_table {
  /* font-family: 'Lato', sans-serif; */
  font-family: "Noto Sans Khmer", sans-serif !important;
  border-collapse: collapse !important;
  width: 100% !important;
  font-size: 9pt !important;
  /* color: black; */
  margin-top: 0.75rem;
}

.print_table td,
.print_table th {
  padding: 4px;
  border: none;
  color: black;
}

.print_table th {
  padding-top: 6px;
  padding-bottom: 6px;
  text-align: left;
}

.border_header {
  border-style: solid;
  border-color: black;
  border-width: 1px;
}

.border_x {
  border-style: solid;
  border-color: black;
  border-width: 0 1px 0 1px;
}

.border_t {
  border-style: solid !important;
  border-color: black !important;
  border-width: 1px 0 0 0;
}

.border_r {
  border-style: solid;
  border-color: black;
  border-width: 0 1px 0 0 !important;
}

.border_dot {
  border-style: dotted !important;
  border-color: #666 !important;
  border-width: 0 0 1px 0 !important;
}

.border_dot_t {
  border-style: dotted !important;
  border-color: #666 !important;
  border-width: 1px 0 0 0 !important;
}

.display-sub {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.pick-item {
  border-bottom-width: 1px;
  border-style: dashed;
  /* border-color: rgb(209, 213, 219); */
  border-color: rgb(0, 0, 0);
  padding-bottom: 0.5rem;
  border-top: 0;
  border-left: 0;
  border-right: 0;
}

.pick-item .index {
  margin-bottom: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 700;
}

.pick-item-title {
  margin-top: 0.25rem;
  overflow-wrap: break-word;
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 600;
}

.pick-item-qty-slot {
  margin-top: 0.25rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.75rem;
  line-height: 1rem;
}

.pick-item-check-pick-qty {
  margin-top: 0.5rem;

  display: flex;

  align-items: center;

  justify-content: space-between;
}

.pick-item-check {
  display: flex;

  align-items: center;

  gap: 0.5rem;
}

.pick-item-checkbox {
  height: 1rem;
  width: 1rem;
  border-width: 1px;
  border-color: rgb(0, 0, 0);
  border-style: solid;
}

.pick-item-qty {
  display: inline-block;
  height: 1rem;
  width: 2rem;
  border-bottom-width: 1px;
  border-color: rgb(0, 0, 0);
  border-top: 0;
  border-left: 0;
  border-right: 0;
  border-style: solid;
}

.pick-item-footer {
  margin-bottom: 0.5rem;

  margin-top: 1rem;

  text-align: center;

  font-size: 0.75rem;

  line-height: 1rem;
}
`;
