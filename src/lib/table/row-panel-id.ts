/** The element id of a SortableTable row panel; plain so server components can link to it. */
export const rowPanelId = (tableId: string, rowKey: string, panelKey: string) => `${tableId}-${rowKey}-${panelKey}`;
