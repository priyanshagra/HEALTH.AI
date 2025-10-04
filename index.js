const express = require('express');
const multer = require('multer');
let cors= require("cors");
const stringSimilarity = require('string-similarity');

const app = express();
app.use(cors());
const port = process.env.PORT || 8000;

// Middleware for parsing JSON bodies
app.use(express.json());

// Setup for handling file uploads in memory
const upload = multer({ storage: multer.memoryStorage() });

// --- Mock Database for Test Normalization ---
// In a real application, this would be in a separate database.
const testReferenceData = [
    {
        name: 'Hemoglobin',
        aliases: ['Hemoglobin', 'Hgb', 'Hemglobin'],
        unit: 'g/dL',
        ref_range: { low: 12.0, high: 15.0 },
        explanation: {
            low: 'Low hemoglobin may be a sign of anemia, which can cause fatigue and weakness.',
            high: 'High hemoglobin can be a sign of dehydration or other medical conditions.'
        }
    },
    {
        name: 'WBC',
        aliases: ['WBC', 'White Blood Cell Count'],
        unit: '/uL',
        ref_range: { low: 4000, high: 11000 },
        explanation: {
            low: 'A low white blood cell count can make you more vulnerable to infections.',
            high: 'A high white blood cell count often indicates your body is fighting an infection.'
        }
    },
    {
        name: 'Platelets',
        aliases: ['Platelets', 'Plt'],
        unit: 'x10^3/uL',
        ref_range: { low: 150, high: 450 },
        explanation: {
            low: 'Low platelets can lead to easy bruising and bleeding.',
            high: 'High platelets can increase the risk of blood clots.'
        }
    }
];


// --- Step 1: OCR / Text Extraction Logic ---
/**
 * Extracts test results from a raw text string.
 * Simulates OCR by splitting lines and cleaning up text.
 * @param {string} text - The raw text from the medical report.
 * @returns {object} - An object containing raw test strings and a confidence score.
 */
function extractTestsFromText(text) {
    // Simulate OCR cleanup: split by newlines, trim whitespace.
    const lines = text.split('\n').map(line => line.trim()).filter(line => line);

    // In a real OCR scenario, confidence would be calculated based on the OCR engine's output.
    return {
        tests_raw: lines,
        confidence: 0.80 // Simulated confidence score
    };
}

// --- Step 2: Test Normalization Logic ---
/**
 * Normalizes raw test strings into a structured JSON format.
 * @param {string[]} tests_raw - An array of raw test strings.
 * @returns {object} - An object containing the array of normalized tests and a confidence score.
 */
function normalizeTests(tests_raw) {
    const normalizedTests = [];
    const hallucinatedTests = [];

    tests_raw.forEach(rawTest => {
        // Regex to parse a line like "Test Name 10.2 unit (Status)"
        const match = rawTest.match(/([a-zA-Z\s,]+)\s+([\d,.]+)\s*([a-zA-Z\/dL\^]+)/i);
        if (!match) return;

        const [, rawName, rawValue, rawUnit] = match;
        const value = parseFloat(rawValue.replace(',', ''));

        // Find the best match for the test name using string similarity
        const testNames = testReferenceData.flatMap(t => t.aliases);
        const { bestMatch } = stringSimilarity.findBestMatch(rawName.trim(), testNames);

        const testDef = testReferenceData.find(t => t.aliases.includes(bestMatch.target));

        if (testDef && bestMatch.rating > 0.6) { // Confidence threshold for matching
            let status = 'normal';
            if (value < testDef.ref_range.low) status = 'low';
            if (value > testDef.ref_range.high) status = 'high';

            normalizedTests.push({
                name: testDef.name,
                value: value,
                unit: testDef.unit,
                status: status,
                ref_range: testDef.ref_range
            });
        } else {
             hallucinatedTests.push(rawTest);
        }
    });
    
    // Guardrail for hallucinated tests
    if (hallucinatedTests.length > 0) {
        return {
            error: "hallucinated tests not present in input",
            hallucinatedTests: hallucinatedTests
        };
    }

    return {
        tests: normalizedTests,
        normalization_confidence: 0.84 // Simulated confidence
    };
}


// --- Step 3: Patient-Friendly Summary Logic ---
/**
 * Generates a simple, patient-friendly summary of test results.
 * @param {object[]} tests - An array of normalized test objects.
 * @returns {object} - An object containing the summary and explanations.
 */
function generatePatientSummary(tests) {
    const abnormalTests = tests.filter(test => test.status !== 'normal');
    if (abnormalTests.length === 0) {
        return {
            summary: 'All test results are within the normal range.',
            explanations: []
        };
    }

    const summaryParts = abnormalTests.map(test => `${test.status} ${test.name}`);
    const summary = summaryParts.join(' and ') + '.';

    const explanations = abnormalTests.map(test => {
         const testDef = testReferenceData.find(t => t.name === test.name);
         return testDef.explanation[test.status];
    });

    return { summary, explanations };
}


// --- API Routes ---

/**
 * A simple root route to check if the service is running.
 */
app.get('/', (req, res) => {
    res.json({ message: 'Welcome to the Medical Report Service!' });
});


/**
 * Route for Step 1: Extract text from a report.
 * Accepts either a raw text string or an image file.
 */
app.post('/api/extract', upload.single('reportImage'), (req, res) => {
    if (req.file) {
        // In a real app, you'd send req.file.buffer to an OCR service.
        // For this example, we'll simulate OCR from a hardcoded string.
        const ocrText = "CBC: Hemglobin 10.2 g/dL (Low)\nWBC 11200 /uL (Hgh)";
        const result = extractTestsFromText(ocrText);
        res.json(result);
    } else if (req.body.text) {
        const result = extractTestsFromText(req.body.text);
        res.json(result);
    } else {
        res.status(400).json({ error: 'Please provide text or an image file.' });
    }
});

/**
 * Route for Step 2: Normalize extracted test data.
 */
app.post('/api/normalize', (req, res) => {
    const { tests_raw } = req.body;
    if (!tests_raw || !Array.isArray(tests_raw)) {
        return res.status(400).json({ error: 'Request body must contain a "tests_raw" array.' });
    }
    const result = normalizeTests(tests_raw);
     if (result.error) {
        return res.status(400).json({ status: "unprocessed", reason: result.error });
    }
    res.json(result);
});

/**
 * Route for Step 3: Generate a patient-friendly summary.
 */
app.post('/api/summarize', (req, res) => {
    const { tests } = req.body;
     if (!tests || !Array.isArray(tests)) {
        return res.status(400).json({ error: 'Request body must contain a "tests" array.' });
    }
    const result = generatePatientSummary(tests);
    res.json(result);
});


/**
 * Route for Step 4: Full processing pipeline.
 * Takes raw text, processes it, and returns the final combined output.
 */
app.post('/api/process-report', (req, res) => {
    const { text } = req.body;
    if (!text) {
        return res.status(400).json({ error: 'Request body must contain "text".' });
    }

    // Step 1: Extract
    const { tests_raw } = extractTestsFromText(text);

    // Step 2: Normalize
    const normalizationResult = normalizeTests(tests_raw);
    if (normalizationResult.error) {
        return res.status(400).json({ status: "unprocessed", reason: normalizationResult.error });
    }
    const { tests } = normalizationResult;


    // Step 3: Summarize
    const { summary } = generatePatientSummary(tests);

    // Final Output
    res.json({
        tests,
        summary,
        status: 'ok'
    });
});


// --- Start the server ---
app.listen(port, () => {
    console.log(`Medical report service listening at http://localhost:${port}`);
});

