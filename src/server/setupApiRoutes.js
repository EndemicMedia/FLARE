// START: setupApiRoutes function
/**
 * Setup API routes for FLARE processing
 * Main processing endpoint and health checks
 */
import { processFlareCommand } from '../services/processFlareCommand.js';
import { processFlareResponse } from '../services/processFlareResponse.js';
import { generateImage } from './routes/generateImage.js';
import { sendError } from './sendError.js';
import { requestSignal } from './requestSignal.js';
import { httpStatus } from './globals.js';
import { parseFlareCommand, validateParsedCommand } from '../../packages/core/dist/index.js';

export function setupApiRoutes(app, context, config) {
  // Main FLARE processing endpoint
  app.post('/process-flare', async (req, res) => {
    const signal = requestSignal(res, context.signal);
    try {
      const { command } = req.body ?? {};

      if (!command || typeof command !== 'string' || command.trim() === '') {
        return res.status(httpStatus.BAD_REQUEST).json({
          success: false,
          error: "Missing or invalid FLARE command. Please provide a valid command string."
        });
      }

      try {
        validateParsedCommand(parseFlareCommand(command.trim()));
      } catch (error) {
        return res.status(httpStatus.BAD_REQUEST).json({ success: false, error: error.message });
      }

      const { result, modelResponses, operations } = await processFlareCommand(
        command.trim(),
        { ...context, signal }
      );

      res.status(httpStatus.OK).json({
        success: true,
        result,
        command: command.trim(),
        modelResponses,
        operations
      });

    } catch (error) {
      console.error("Error processing FLARE command:", error.message);
      // Nobody is left to answer.
      if (res.destroyed) return;
      sendError(res, error);
    }
  });

  // Text processing endpoint - processes documents with embedded FLARE commands
  app.post('/process-text', async (req, res) => {
    const signal = requestSignal(res, context.signal);
    try {
      const { text } = req.body ?? {};

      if (!text || typeof text !== 'string' || text.trim() === '') {
        return res.status(httpStatus.BAD_REQUEST).json({
          success: false,
          error: "Missing or invalid text. Please provide text containing FLARE commands."
        });
      }

      const report = [];
      const processedText = await processFlareResponse(text, { ...context, signal }, report);
      const commands = report.map(({ cause, ...entry }) => entry);
      const body = { originalText: text, processedText, commands };

      if (report.length > 0 && report.every((entry) => !entry.success)) {
        // A relay or server failure outranks commands that were simply invalid.
        const failed = report.find((entry) => entry.status !== undefined);
        if (failed) return sendError(res, failed.cause, body);
        return res.status(httpStatus.BAD_REQUEST).json({ success: false, error: report[0].error, ...body });
      }

      res.status(httpStatus.OK).json({
        success: true,
        ...body,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      console.error("Error processing text with FLARE commands:", error.message);
      if (res.destroyed) return;
      sendError(res, error);
    }
  });

  // Parse-only endpoint: validates and returns the parsed FLARE structure
  // without executing any model queries. Used by the visual editor to
  // convert FLARE syntax into an editable graph.
  app.post('/parse-flare', (req, res) => {
    try {
      const { command } = req.body ?? {};

      if (!command || typeof command !== 'string' || command.trim() === '') {
        return res.status(httpStatus.BAD_REQUEST).json({
          error: 'Missing or invalid FLARE command. Please provide a valid command string.',
          success: false
        });
      }

      const parsed = parseFlareCommand(command.trim());
      validateParsedCommand(parsed);

      res.status(httpStatus.OK).json({
        success: true,
        parsed,
        command: command.trim()
      });
    } catch (error) {
      res.status(httpStatus.BAD_REQUEST).json({
        error: error.message || 'Failed to parse FLARE command.',
        success: false
      });
    }
  });

  // Image generation endpoint
  app.post('/generate-image', generateImage(context, config));

  // Health check endpoint
  app.get('/health', (req, res) => {
    res.status(httpStatus.OK).json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: '2.0.0',
      relayKeyConfigured: Boolean(context.provider.authHeaders().Authorization)
    });
  });
}
// END: setupApiRoutes function