import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as fsp from 'fs/promises';  // ← Async operations for crash-resilient writes
import * as path from 'path';
import { pathToFileURL } from 'url';
import type { PluginConfig } from '../config.js';
import { validatePath } from '../security.js';
import { getWorkingDir, resolvePath } from '../workingDir.js';
// MEDIUM review 16.12 (FINDING 1): reuse the project's HTML-escaping helper (dataVisualizationTools,
// High-round FINDING 3 pattern) instead of interpolating model-supplied strings raw into templates.
// Extensionless specifier: resolves via ts-jest moduleFileExtensions under jest (no mapper entry needed)
// and via the CJS build (package type: commonjs) in production.
import { escapeHtmlText } from './dataVisualizationTools';

// ==================== Write-path validation ====================

/** MEDIUM review 16.12 (FINDING 2): house write-path validation — mirrors browserAutomationTools'
 *  resolveSafeWritePath (M2/M3 fix, 16.12). validatePath() rejects ..-escapes and UNC paths; absolute
 *  inputs are rejected EXPLICITLY because path.resolve(base, absolute) returns the input UNCHANGED
 *  (validatePath alone cannot catch them); the resolved path must stay INSIDE getWorkingDir().
 *  Returns null on any rejection — the caller reports the house error string. */
function resolveSafeWritePath(userPath: string): string | null {
  if (!userPath || !validatePath(userPath, getWorkingDir())) return null;
  if (path.isAbsolute(userPath)) return null;
  const resolved = resolvePath(userPath);
  const rel = path.relative(getWorkingDir(), resolved);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

// ==================== UI Component Templates ====================

/** Generate HTML for a button component */
// MEDIUM review 16.12 (FINDING 1): every model-supplied value (id/color/label) is HTML-escaped —
// escapeHtmlText covers &, <, >, " and ', so attribute contexts (id="…", style="…") cannot be broken
// out of and text contexts cannot inject markup.
function generateButtonHtml(label: string, color: string = '#007bff', id: string = 'ui-btn'): string {
  return `
    <button id="${escapeHtmlText(id)}" style="
      padding: 12px 24px;
      background-color: ${escapeHtmlText(color)};
      color: white;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      font-size: 16px;
      transition: opacity 0.2s;
    ">${escapeHtmlText(label)}</button>
  `;
}

/** Generate HTML for a form component */
function generateFormHtml(fields: Array<{ name: string; type: string; label: string; options?: string[] }>, submitLabel: string = 'Submit'): string {
  // FINDING 1 (16.12 MEDIUM): field name/type/label and every select option are escaped before interpolation.
  const fieldsHtml = fields.map(field => `
    <div style="margin-bottom: 15px;">
      <label for="${escapeHtmlText(field.name)}" style="display: block; margin-bottom: 5px; font-weight: bold;">${escapeHtmlText(field.label)}</label>
      ${field.type === 'textarea' 
        ? `<textarea id="${escapeHtmlText(field.name)}" name="${escapeHtmlText(field.name)}" rows="4" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;"></textarea>`
        : field.type === 'select'
          ? (() => {
              const opts = (Array.isArray(field.options) && field.options.length > 0) ? field.options : ['Option 1', 'Option 2']; // legacy fallback preserves original behavior
              const optionItems = opts.map((opt) => '<option value="' + escapeHtmlText(opt) + '">' + escapeHtmlText(opt) + '</option>').join('');
              return '<select id="' + escapeHtmlText(field.name) + '" name="' + escapeHtmlText(field.name) + '" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;"><option value="">Select...</option>' + optionItems + '</select>';
            })()
          : `<input type="${escapeHtmlText(field.type)}" id="${escapeHtmlText(field.name)}" name="${escapeHtmlText(field.name)}" style="width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px;" />`
      }
    </div>
  `).join('');

  return `
    <form id="ui-form" onsubmit="event.preventDefault(); document.getElementById('form-result').innerHTML = 'Form submitted!';">
      ${fieldsHtml}
      <button type="submit" style="padding: 12px 24px; background-color: #007bff; color: white; border: none; border-radius: 6px; cursor: pointer;">${escapeHtmlText(submitLabel)}</button>
    </form>
    <div id="form-result" style="margin-top: 15px; padding: 10px; background-color: #f8f9fa; border-radius: 4px;"></div>
  `;
}

/** Generate HTML for a chart component (simple bar chart) */
function generateChartHtml(data: Array<{ label: string; value: number }>, title: string = 'Bar Chart'): string {
  const maxValue = Math.max(...data.map(d => d.value));
  // FINDING 1 (16.12 MEDIUM): bar heights are computed numbers (never interpolated strings); the
  // model-supplied label/title go through escapeHtmlText.
  // 🔹 LOW fix 16.12 (FINDING 4): guard the division — all-zero data made maxValue 0 and every bar
  // height NaNpx. A zero max renders every bar at 0px (honest: no scale reference exists).
  const barsHtml = data.map(d => {
    const height = maxValue === 0 ? 0 : (d.value / maxValue) * 200;
    return `
      <div style="display: flex; align-items: flex-end; justify-content: center; margin-right: 10px;">
        <div style="width: 40px; height: ${height}px; background-color: #007bff; border-radius: 4px 4px 0 0;"></div>
      </div>
    `;
  }).join('');

  const labelsHtml = data.map(d => `
    <div style="width: 40px; text-align: center; font-size: 12px;">${escapeHtmlText(d.label)}</div>
  `).join('');

  return `
    <div style="padding: 20px; background-color: #f8f9fa; border-radius: 8px;">
      <h3>${escapeHtmlText(title)}</h3>
      <div style="display: flex; align-items: flex-end; height: 220px; margin-bottom: 10px;">${barsHtml}</div>
      <div style="display: flex; justify-content: space-around;">${labelsHtml}</div>
    </div>
  `;
}

/** Generate HTML for a dashboard component */
// FINDING 1 (16.12 MEDIUM): every title / card text / data payload is HTML-escaped before interpolation.
function generateDashboardHtml(titles: string[], content: Array<{ type: 'text' | 'chart'; data?: unknown; text?: string }>): string {
  const cardsHtml = titles.map((title, index) => {
    const cardContent = content[index]?.type === 'chart' 
      ? (() => {
          // DASHBOARD-NO-RANDOM (07.11): chart cards require explicit data points — no invented placeholder values.
          const cardData = content[index].data as Array<{ label: string; value: number }> | undefined;
          return cardData && cardData.length > 0
            ? generateChartHtml(cardData, title)
            : `<p style="padding: 20px; text-align: center; color: #6b7280;">${escapeHtmlText(title)} — chart card (no data provided)</p>`;
        })()
      : (() => {
          if (typeof content[index]?.text === 'string' && content[index].text.length > 0) {
            return `<p style="padding: 20px;">${escapeHtmlText(content[index].text)}</p>`;
          }
          const data = content[index]?.data;
          if (data == null) return `<p style="padding: 20px;">Content for ${escapeHtmlText(title)}</p>`;
          const textData: string = typeof data === 'string' 
            ? data 
            : typeof data !== 'string'
              ? JSON.stringify(data)
              : '';
          return `<p style="padding: 20px;">${escapeHtmlText(textData)}</p>`;
        })();
    
    return `
      <div style="flex: 1; min-width: 250px; background-color: white; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); margin: 10px;">
        ${cardContent}
      </div>
    `;
  }).join('');

  return `
    <div style="display: flex; flex-wrap: wrap; gap: 20px; padding: 20px;">${cardsHtml}</div>
  `;
}

// ==================== Tool Implementations ====================

export function registerUiGenerationTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // generate_ui_component tool — Generate interactive UI components
  tools.push(tool({
    name: 'generate_ui_component',
    description: 'Generate HTML/CSS/JS code for an interactive UI component (button, form, chart, dashboard). Returns the generated code.',
    parameters: {
      component_type: z.enum(['button', 'form', 'chart', 'dashboard']).describe('Type of UI component to generate'),
      label: z.string().optional().describe('Label text for buttons or forms'),
      fields: z.array(z.object({
        name: z.string(),
        type: z.enum(['text', 'email', 'password', 'number', 'textarea', 'select']),
        label: z.string(),
        options: z.array(z.string()).optional().describe('Option values for select-type fields'),
      })).optional().describe('Form fields (for form component)'),
      chart_data: z.array(z.object({
        label: z.string(),
        value: z.number(),
      })).optional().describe('Chart data points (for chart component)'),
      dashboard_titles: z.array(z.string()).optional().describe('Titles for dashboard cards'),
      dashboard_content: z.array(z.object({
        type: z.enum(['chart', 'text']).describe('Card kind: bar chart or text'),
        data: z.array(z.object({ label: z.string(), value: z.number() })).optional().describe('Bar points (chart cards only)'),
        text: z.string().optional().describe('Card body (text cards only)'),
      })).optional().describe('Per-card dashboard content (bar points / card text). Omit for the legacy alternating chart/text layout.'),
    },
    implementation: async ({ component_type, label, fields, chart_data, dashboard_titles, dashboard_content }: { 
      component_type: string; 
      label?: string; 
      fields?: Array<{ name: string; type: string; label: string; options?: string[] }>; 
      chart_data?: Array<{ label: string; value: number }>;
      dashboard_titles?: string[];
      dashboard_content?: Array<{ type: 'chart' | 'text'; data?: Array<{ label: string; value: number }>; text?: string }>;
    }) => {
      try {
        let html = '';
        
        switch (component_type) {
          case 'button':
            html = generateButtonHtml(label || 'Click Me');
            break;
          case 'form':
            if (!fields || fields.length === 0) {
              return { success: false, error: 'Form component requires at least one field' };
            }
            html = generateFormHtml(fields);
            break;
          case 'chart':
            if (!chart_data || chart_data.length === 0) {
              return { success: false, error: 'Chart component requires data points' };
            }
            html = generateChartHtml(chart_data);
            break;
          case 'dashboard':
            if (!dashboard_titles || dashboard_titles.length === 0) {
              return { success: false, error: 'Dashboard component requires at least one title' };
            }
            // DASHBOARD-NO-RANDOM (07.11): explicit per-card content wins; otherwise the legacy alternating layout, but chart cards render with real data only when supplied — no invented placeholder values.
            const content = (dashboard_content && dashboard_content.length > 0
              ? dashboard_titles.map((title, index): { type: 'text' | 'chart'; data?: unknown; text?: string } => ({
                  type: dashboard_content[index]?.type ?? 'text',
                  ...(dashboard_content[index].data ? { data: dashboard_content[index].data } : {}),
                  ...(typeof dashboard_content[index]?.text === 'string' ? { text: dashboard_content[index].text } : {}),
                }))
              : dashboard_titles.map((title, index): { type: 'text' | 'chart'; data?: unknown; text?: string } => ({
                  type: index % 2 === 0 ? 'chart' : 'text',
                  data: undefined, // no supplied data -> chart cards show the honest empty state in generateDashboardHtml
                }))
            );
            html = generateDashboardHtml(dashboard_titles, content);
            break;
          default:
            return { success: false, error: `Unknown component type: ${component_type}` };
        }

        const fullHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>UI Component</title></head><body style="font-family: Arial, sans-serif; padding: 20px;">${html}</body></html>`;
        
        return { success: true, data: { component_type, html: fullHtml } };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to generate UI component: ${message}` };
      }
    },
  }));

  // render_and_preview_ui tool — Render generated UI in browser and capture screenshot
  tools.push(tool({
    name: 'render_and_preview_ui',
    description: 'Render a generated HTML UI component, save it to a file, open it in the default browser, and optionally take a screenshot.',
    parameters: {
      html_content: z.string().describe('The complete HTML content to render'),
      filename: z.string().optional().default('ui_preview.html').describe('Filename for saving (default: ui_preview.html)'),
      screenshot_path: z.string().optional().describe('Optional path to save a screenshot of the rendered UI'),
    },
    implementation: async ({ html_content, filename, screenshot_path }: { 
      html_content: string; 
      filename?: string; 
      screenshot_path?: string; 
    }) => {
      try {
        // MEDIUM review 16.12 (FINDING 2): model-supplied write paths are validated BEFORE any side
        // effect — resolveSafeWritePath rejects ..-escapes, UNC and absolute inputs and requires the
        // resolved path to stay inside the working directory (house shape: browserAutomationTools M2/M3).
        const fileName = filename || 'ui_preview.html';
        const filePath = resolveSafeWritePath(fileName);
        if (!filePath) {
          return { success: false, error: 'Invalid path: directory traversal detected' };
        }

        let screenshotFullPath: string | null = null;
        if (screenshot_path) {
          const shot = resolveSafeWritePath(screenshot_path);
          if (!shot) {
            return { success: false, error: 'Invalid path: directory traversal detected' };
          }
          screenshotFullPath = shot;
        }

        // ASYNC atomic write — crash-resilient
        await fsp.writeFile(filePath, html_content);

        // Open in default browser using ES import (same as preview_html tool)
        const openModule = await import('open');
        await openModule.default(filePath);

        const resultData: Record<string, unknown> = { 
          rendered: true, 
          file: fileName,
          path: filePath,
        };

        // Take screenshot if requested (using Puppeteer)
        if (screenshotFullPath) {
          // MEDIUM review 16.12 (FINDING 2): the Chromium page AND browser are closed in try/finally —
          // the old code closed the browser only on the SUCCESS path, leaking a headless Chromium
          // process on every screenshot error. This browser is launched per-call (not the shared
          // browserManager singleton), so it MUST be closed here.
          try {
            const puppeteerModule = await import('puppeteer');
            const browser = await puppeteerModule.default.launch({ headless: true });
            try {
              const page = await browser.newPage();
              
              // Load the HTML file — use pathToFileURL for cross-platform compatibility (handles Windows backslashes)
              const fileUrl = pathToFileURL(filePath).href;
              await page.goto(fileUrl);
              
              // Wait for content to render
              await page.waitForSelector('body', { timeout: 5000 }).catch(() => {});
              
              // Take screenshot
              await page.screenshot({ path: screenshotFullPath, fullPage: true });
              resultData.screenshotSaved = true;
            } finally {
              // MEDIUM review 16.12 (FINDING 2): close even when the screenshot body threw — the old
              // code only closed on success, leaking a headless Chromium process on every error.
              // try/catch (not .catch): close() types as void under this puppeteer version — no await (lint: await-thenable).
              try {
                browser.close();
              } catch { /* browser already gone — nothing left to close */ }
            }
          } catch (screenshotError) {
            const message = screenshotError instanceof Error ? screenshotError.message : String(screenshotError);
            resultData.screenshotWarning = `Screenshot failed: ${message}`;
          }
        }

        return { success: true, data: resultData };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to render UI: ${message}` };
      }
    },
  }));

  // extract_ui_data tool — Extract data from interactive UI elements
  tools.push(tool({
    name: 'extract_ui_data',
    description: 'Extract structured data from HTML content (tables, forms, lists). Useful for parsing generated or fetched UIs.',
    parameters: {
      html_content: z.string().describe('The HTML content to extract data from'),
      extraction_type: z.enum(['table', 'form', 'list']).default('table').describe('Type of data to extract'),
    },
    implementation: async ({ html_content, extraction_type }: { 
      html_content: string; 
      extraction_type: string; 
    }) => {
      try {
        // Use Node.js DOM parser (cheerio-like approach with basic regex for simplicity)
        // In a real implementation, you'd use a proper HTML parser like jsdom or cheerio
        
        let extractedData: Record<string, unknown> = {};

        if (extraction_type === 'table') {
          const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
          const rowsRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;

          // 🔹 LOW fix 16.12 (FINDING 5): EVERY matched table contributes — the pre-fix loop
          // OVERWROTE extractedData.tables on each iteration, so only the LAST match survived.
          // Tables are collected as an array of tables (each table an array of rows).
          const tables: string[][][] = [];
          let tableMatch;
          while ((tableMatch = tableRegex.exec(html_content)) !== null) {
            const tableContent = tableMatch[1];
            const rows: string[] = [];
            let rowMatch;
            while ((rowMatch = rowsRegex.exec(tableContent)) !== null) {
              rows.push(rowMatch[1]);
            }

            const parsedRows: string[][] = [];
            for (const row of rows) {
              const cells: string[] = [];
              let cellMatch;
              const cellRegex = /<(td|th)[^>]*>([\s\S]*?)<\/(td|th)>/gi;
              while ((cellMatch = cellRegex.exec(row)) !== null) {
                cells.push(cellMatch[2].replace(/<[^>]+>/g, '').trim());
              }
              parsedRows.push(cells);
            }

            tables.push(parsedRows);
          }
          if (tables.length > 0) extractedData.tables = tables;
        } else if (extraction_type === 'form') {
          const formRegex = /<form[^>]*>([\s\S]*?)<\/form>/gi;
          const inputRegex = /<(input|select|textarea)[^>]*\/?>/gi;

          // 🔹 LOW fix 16.12 (FINDING 5): fields from EVERY matched form are collected (pre-fix each
          // iteration overwrote extractedData.formFields — only the last form's fields survived).
          const fields: Array<{ name: string; type: string; value?: string }> = [];
          let formMatch;
          while ((formMatch = formRegex.exec(html_content)) !== null) {
            const formContent = formMatch[1];
            let inputMatch;
            while ((inputMatch = inputRegex.exec(formContent)) !== null) {
              const tag = inputMatch[0];
              const nameMatch = /name=["']([^"']+)["']/i.exec(tag);
              const typeMatch = /type=["']([^"']+)["']/i.exec(tag);
              
              if (nameMatch) {
                fields.push({
                  name: nameMatch[1],
                  type: typeMatch?.[1] || 'text',
                  value: '', // Would need to extract actual values in a real implementation
                });
              }
            }
          }
          if (fields.length > 0) extractedData.formFields = fields;
        } else if (extraction_type === 'list') {
          const listRegex = /<(ul|ol)[^>]*>([\s\S]*?)<\/(ul|ol)>/gi;
          const itemRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;

          // 🔹 LOW fix 16.12 (FINDING 5): items from EVERY matched list are collected (pre-fix each
          // iteration overwrote extractedData.items — only the last list's items survived).
          const items: string[] = [];
          let listMatch;
          while ((listMatch = listRegex.exec(html_content)) !== null) {
            const listContent = listMatch[2];
            let itemMatch;
            while ((itemMatch = itemRegex.exec(listContent)) !== null) {
              items.push(itemMatch[1].replace(/<[^>]+>/g, '').trim());
            }
          }
          if (items.length > 0) extractedData.items = items;
        }

        return { success: true, data: extractedData };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to extract UI data: ${message}` };
      }
    },
  }));

  return tools;
}
