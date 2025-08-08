import React, { useState, useEffect } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, onSnapshot, collection, query, addDoc } from 'firebase/firestore';

// Global variables provided by the Canvas environment
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

// Helper function to convert PCM to WAV (from TTS instructions)
function pcmToWav(pcmData, sampleRate) {
    const pcm16 = new Int16Array(pcmData);
    const numChannels = 1;
    const bytesPerSample = 2; // 16-bit PCM
    const byteRate = numChannels * sampleRate * bytesPerSample;
    const blockAlign = numChannels * bytesPerSample;
    const dataSize = pcm16.length * bytesPerSample;

    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    // RIFF chunk
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(view, 8, 'WAVE');

    // fmt chunk
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true); // Subchunk1Size
    view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bytesPerSample * 8, true); // BitsPerSample

    // data chunk
    writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    // Write PCM data
    let offset = 44;
    for (let i = 0; i < pcm16.length; i++, offset += 2) {
        view.setInt16(offset, pcm16[i], true);
    }

    return new Blob([view], { type: 'audio/wav' });
}

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

function base64ToArrayBuffer(base64) {
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
}

const App = () => {
    const [db, setDb] = useState(null);
    const [auth, setAuth] = useState(null);
    const [userId, setUserId] = useState(null);
    const [isAuthReady, setIsAuthReady] = useState(false);
    // Initial sample data for demonstration
    const [tireData, setTireData] = useState([
        { tire: 'Front Left', pressure: 32, temperature: 55, vibration: 0.3, timestamp: new Date().toISOString() },
        { tire: 'Front Right', pressure: 33, temperature: 58, vibration: 0.2, timestamp: new Date().toISOString() },
        { tire: 'Rear Left', pressure: 31, temperature: 50, vibration: 0.4, timestamp: new Date().toISOString() },
        { tire: 'Rear Right', pressure: 32, temperature: 52, vibration: 0.35, timestamp: new Date().toISOString() },
    ]);
    const [roadCondition, setRoadCondition] = useState('Smooth');
    const [alertMessage, setAlertMessage] = useState('');
    const [loadingTTS, setLoadingTTS] = useState(false); // For TTS loading
    const [loadingLLM, setLoadingLLM] = useState(false); // For LLM advice/analysis loading

    // State for LLM-generated content and modal visibility
    const [llmAdvice, setLlmAdvice] = useState('');
    const [llmAnalysis, setLlmAnalysis] = useState('');
    const [showModal, setShowModal] = useState(false);
    const [modalContent, setModalContent] = useState({ title: '', text: '' });

    // Initialize Firebase and set up auth listener
    useEffect(() => {
        const app = initializeApp(firebaseConfig);
        const firestoreDb = getFirestore(app);
        const firebaseAuth = getAuth(app);

        setDb(firestoreDb);
        setAuth(firebaseAuth);

        const unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
            if (user) {
                setUserId(user.uid);
            } else {
                // Sign in anonymously if no initial token or user
                try {
                    if (initialAuthToken) {
                        await signInWithCustomToken(firebaseAuth, initialAuthToken);
                    } else {
                        await signInAnonymously(firebaseAuth);
                    }
                    setUserId(firebaseAuth.currentUser?.uid || crypto.randomUUID()); // Ensure userId is set
                } catch (error) {
                    console.error("Error signing in:", error);
                    setUserId(crypto.randomUUID()); // Fallback to random ID
                }
            }
            setIsAuthReady(true);
        });

        return () => unsubscribe();
    }, []);

    // Fetch data once auth is ready
    useEffect(() => {
        if (db && userId && isAuthReady) {
            // Listen for real-time tire data
            const tireDataRef = collection(db, `artifacts/${appId}/users/${userId}/tire_data`);
            const q = query(tireDataRef); // Fetch all documents

            const unsubscribeTireData = onSnapshot(q, (snapshot) => {
                if (!snapshot.empty) {
                    const allData = snapshot.docs.map(doc => doc.data());
                    // Sort data by timestamp in memory to get the latest
                    allData.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
                    const latestData = allData[0];

                    // Update all tire data if needed, but display only the latest
                    setTireData([latestData]);
                    
                    // Simulate road condition from tire data for demonstration
                    if (latestData.vibration > 0.7) {
                        setRoadCondition('Rough');
                    } else if (latestData.vibration > 0.4) {
                        setRoadCondition('Uneven');
                    } else {
                        setRoadCondition('Smooth');
                    }

                    // Simulate alerts
                    if (latestData.pressure < 28) {
                        setAlertMessage(`Low Pressure: ${latestData.tire}, ${latestData.pressure} PSI!`);
                    } else if (latestData.temperature > 80) {
                        setAlertMessage(`High Temperature: ${latestData.tire}, ${latestData.temperature}°C!`);
                    } else {
                        setAlertMessage('');
                    }
                }
            }, (error) => {
                console.error("Error fetching tire data:", error);
            });

            return () => unsubscribeTireData();
        }
    }, [db, userId, isAuthReady]);

    // Function to simulate new sensor data (for demonstration)
    const simulateNewData = async () => {
        if (!db || !userId) {
            console.error("Firestore not initialized or user not authenticated.");
            return;
        }

        let newPressure, newTemperature, newVibration;
        const tires = ['Front Left', 'Front Right', 'Rear Left', 'Rear Right'];
        const randomTire = tires[Math.floor(Math.random() * tires.length)];

        // Introduce scenarios for demonstration
        const scenario = Math.random();
        if (scenario < 0.2) { // 20% chance of low pressure
            newPressure = Math.floor(Math.random() * (27 - 20 + 1)) + 20; // 20-27 PSI (low)
            newTemperature = Math.floor(Math.random() * (60 - 40 + 1)) + 40;
            newVibration = parseFloat((Math.random() * (0.5 - 0.2) + 0.2).toFixed(2));
        } else if (scenario < 0.4) { // 20% chance of high temperature
            newPressure = Math.floor(Math.random() * (35 - 30 + 1)) + 30;
            newTemperature = Math.floor(Math.random() * (95 - 85 + 1)) + 85; // 85-95 C (high)
            newVibration = parseFloat((Math.random() * (0.6 - 0.3) + 0.3).toFixed(2));
        } else if (scenario < 0.6) { // 20% chance of rough road
            newPressure = Math.floor(Math.random() * (35 - 30 + 1)) + 30;
            newTemperature = Math.floor(Math.random() * (70 - 50 + 1)) + 50;
            newVibration = parseFloat((Math.random() * (0.9 - 0.7) + 0.7).toFixed(2)); // 0.7-0.9 (rough)
        } else { // 40% chance of normal conditions
            newPressure = Math.floor(Math.random() * (35 - 30 + 1)) + 30; // 30-35 PSI (normal)
            newTemperature = Math.floor(Math.random() * (70 - 50 + 1)) + 50; // 50-70 C (normal)
            newVibration = parseFloat((Math.random() * (0.4 - 0.2) + 0.2).toFixed(2)); // 0.2-0.4 (smooth)
        }

        const newData = {
            tire: randomTire,
            pressure: newPressure,
            temperature: newTemperature,
            vibration: newVibration,
            timestamp: new Date().toISOString(),
        };

        try {
            const tireDataCollection = collection(db, `artifacts/${appId}/users/${userId}/tire_data`);
            await addDoc(tireDataCollection, newData);
            console.log("Simulated data added:", newData);
        } catch (e) {
            console.error("Error adding simulated document: ", e);
        }
    };

    // Function to generate and play TTS
    const generateAndPlayTTS = async (text) => {
        setLoadingTTS(true);
        try {
            const payload = {
                contents: [{
                    parts: [{ text: text }]
                }],
                generationConfig: {
                    responseModalities: ["AUDIO"],
                    speechConfig: {
                        voiceConfig: {
                            prebuiltVoiceConfig: { voiceName: "Kore" }
                        }
                    }
                },
                model: "gemini-2.5-flash-preview-tts"
            };

            const apiKey = ""; // Leave as-is, Canvas will provide
            const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${apiKey}`;

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const result = await response.json();
            const part = result?.candidates?.[0]?.content?.parts?.[0];
            const audioData = part?.inlineData?.data;
            const mimeType = part?.inlineData?.mimeType;

            if (audioData && mimeType && mimeType.startsWith("audio/")) {
                const sampleRateMatch = mimeType.match(/rate=(\d+)/);
                const sampleRate = sampleRateMatch ? parseInt(sampleRateMatch[1], 10) : 16000; // Default if not found

                const pcmData = base64ToArrayBuffer(audioData);
                const wavBlob = pcmToWav(pcmData, sampleRate);
                const audioUrl = URL.createObjectURL(wavBlob);
                const audio = new Audio(audioUrl);
                audio.play();
            } else {
                console.error("No audio data or unexpected mime type in TTS response:", result);
            }
        } catch (error) {
            console.error("Error generating or playing TTS:", error);
        } finally {
            setLoadingTTS(false);
        }
    };

    // Function to get Tire Maintenance Advice from LLM
    const getTireMaintenanceAdvice = async () => {
        setLoadingLLM(true);
        setShowModal(true);
        setModalContent({ title: 'Tire Maintenance Advice ✨', text: 'Generating advice...' });

        const latestTire = tireData[0]; // Assuming tireData always has the latest entry
        let prompt = `Based on the following tire health data: Tire: ${latestTire.tire}, Pressure: ${latestTire.pressure} PSI, Temperature: ${latestTire.temperature}°C, Vibration: ${latestTire.vibration}.`;

        if (alertMessage) {
            prompt += ` There is an active alert: "${alertMessage}".`;
        } else {
            prompt += ` All current readings are normal.`;
        }
        prompt += ` Please provide concise, actionable maintenance advice or troubleshooting steps for this tire. Focus on what a driver should do.`;

        try {
            const payload = {
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0.7,
                    topP: 0.95,
                    topK: 40,
                },
            };

            const apiKey = "";
            const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-05-20:generateContent?key=${apiKey}`;

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const result = await response.json();
            if (result.candidates && result.candidates.length > 0 && result.candidates[0].content && result.candidates[0].content.parts && result.candidates[0].content.parts.length > 0) {
                const text = result.candidates[0].content.parts[0].text;
                setLlmAdvice(text);
                setModalContent({ title: 'Tire Maintenance Advice ✨', text: text });
            } else {
                setLlmAdvice("Could not generate advice. Please try again.");
                setModalContent({ title: 'Tire Maintenance Advice ✨', text: "Could not generate advice. Please try again." });
            }
        } catch (error) {
            console.error("Error generating tire advice:", error);
            setLlmAdvice("Error generating advice. Please check console.");
            setModalContent({ title: 'Tire Maintenance Advice ✨', text: "Error generating advice. Please check console." });
        } finally {
            setLoadingLLM(false);
        }
    };

    // Function to get Road Condition Impact Analysis from LLM
    const getRoadImpactAnalysis = async () => {
        setLoadingLLM(true);
        setShowModal(true);
        setModalContent({ title: 'Road Condition Impact Analysis ✨', text: 'Analyzing impact...' });

        const prompt = `The current road condition is detected as "${roadCondition}". Please explain the potential impact of this road condition on vehicle tires and overall driving, and suggest any proactive driving adjustments a driver should consider. Keep it concise and practical.`;

        try {
            const payload = {
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0.7,
                    topP: 0.95,
                    topK: 40,
                },
            };

            const apiKey = "";
            const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-05-20:generateContent?key=${apiKey}`;

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const result = await response.json();
            if (result.candidates && result.candidates.length > 0 && result.candidates[0].content && result.candidates[0].content.parts && result.candidates[0].content.parts.length > 0) {
                const text = result.candidates[0].content.parts[0].text;
                setLlmAnalysis(text);
                setModalContent({ title: 'Road Condition Impact Analysis ✨', text: text });
            } else {
                setLlmAnalysis("Could not analyze road impact. Please try again.");
                setModalContent({ title: 'Road Condition Impact Analysis ✨', text: "Could not analyze road impact. Please try again." });
            }
        } catch (error) {
            console.error("Error generating road impact analysis:", error);
            setLlmAnalysis("Error analyzing road impact. Please check console.");
            setModalContent({ title: 'Road Condition Impact Analysis ✨', text: "Error analyzing road impact. Please check console." });
        } finally {
            setLoadingLLM(false);
        }
    };

    // Effect to initialize Leaflet map
    useEffect(() => {
        // Only initialize if the map container exists and Leaflet is not already loaded
        if (document.getElementById('mapid') && !window.mapInstance) {
            // Dynamically load Leaflet CSS
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
            link.integrity = 'sha256-p4NxAoJBhfRdbAukxAzROJzHfVNAWAtrxkQoUFFLRUA=';
            link.crossOrigin = '';
            document.head.appendChild(link);

            // Dynamically load Leaflet JS
            const script = document.createElement('script');
            script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
            script.integrity = 'sha256-p4NxAoJBhfRdbAukxAzROJzHfVNAWAtrxkQoUFFLRUA=';
            script.crossOrigin = '';
            script.onload = () => {
                // Ensure L is defined before initializing the map
                if (window.L) {
                    const coimbatoreLat = 11.0168;
                    const coimbatoreLon = 76.9558;
                    const zoomLevel = 13;

                    const map = window.L.map('mapid').setView([coimbatoreLat, coimbatoreLon], zoomLevel);
                    window.mapInstance = map;

                    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    }).addTo(map);

                    window.L.marker([coimbatoreLat + 0.01, coimbatoreLon + 0.01])
                        .addTo(map)
                        .bindPopup('A sample data point near Coimbatore.')
                        .openPopup();
                } else {
                    console.error("Leaflet (L) is not defined after script load.");
                }
            };
            document.body.appendChild(script);

            // Cleanup function for when the component unmounts
            return () => {
                if (window.mapInstance) {
                    window.mapInstance.remove();
                    window.mapInstance = null;
                }
                // Remove dynamically added script and link elements
                if (link.parentNode) link.parentNode.removeChild(link);
                if (script.parentNode) script.parentNode.removeChild(script);
            };
        }
    }, []); // Empty dependency array means this runs once on mount


    return (
        <div className="min-h-screen bg-gradient-to-br from-gray-900 to-gray-700 text-white p-4 sm:p-8 font-inter">
            <script src="https://cdn.tailwindcss.com"></script>
            <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet" />
            {/* Removed Leaflet CSS and JS links from here as they are now dynamically loaded */}

            <style>
                {`
                body {
                    font-family: 'Inter', sans-serif;
                }
                .card {
                    background: rgba(255, 255, 255, 0.1);
                    backdrop-filter: blur(10px);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
                }
                .btn-primary {
                    background: linear-gradient(145deg, #6366f1, #4f46e5);
                    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
                    transition: all 0.2s ease-in-out;
                }
                .btn-primary:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 6px 8px rgba(0, 0, 0, 0.15);
                }
                .btn-tts {
                    background: linear-gradient(145deg, #22c55e, #16a34a);
                    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
                    transition: all 0.2s ease-in-out;
                }
                .btn-tts:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 6px 8px rgba(0, 0, 0, 0.15);
                }
                .btn-llm {
                    background: linear-gradient(145deg, #f97316, #ea580c); /* Orange gradient */
                    box-shadow: 0 44px 6px rgba(0, 0, 0, 0.1);
                    transition: all 0.2s ease-in-out;
                }
                .btn-llm:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 6px 8px rgba(0, 0, 0, 0.15);
                }
                .modal-overlay {
                    background-color: rgba(0, 0, 0, 0.75);
                }
                .modal-content {
                    background: #1f2937; /* Dark gray */
                    border: 1px solid rgba(255, 255, 255, 0.2);
                }
                #mapid {
                    height: 300px; /* Fixed height for the map */
                    width: 100%;
                    border-radius: 0.75rem; /* rounded-xl */
                    margin-top: 1.5rem; /* mt-6 */
                }
                `}
            </style>

            <header className="text-center mb-10">
                <h1 className="text-4xl sm:text-5xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-600 mb-2">
                    AI Tire Health & Road Adaptation
                </h1>
                <p className="text-lg text-gray-300">Real-time insights for safer journeys</p>
                <p className="text-sm text-gray-400 mt-2">User ID: {userId || 'Loading...'}</p>
            </header>

            <main className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Tire Health Status Card */}
                <section className="card p-6 rounded-xl">
                    <h2 className="text-2xl font-semibold mb-4 text-blue-300">Tire Health Status</h2>
                    {tireData.length > 0 ? (
                        <div className="space-y-4">
                            {tireData.map((data, index) => (
                                <div key={index} className="bg-gray-800 p-4 rounded-lg shadow-inner">
                                    <p className="text-xl font-medium mb-1">{data.tire}</p>
                                    <p>Pressure: <span className="font-bold text-yellow-300">{data.pressure} PSI</span></p>
                                    <p>Temperature: <span className="font-bold text-red-300">{data.temperature}°C</span></p>
                                    <p>Vibration: <span className="font-bold text-green-300">{data.vibration}</span></p>
                                    <p className="text-sm text-gray-400 mt-2">Last Updated: {new Date(data.timestamp).toLocaleTimeString()}</p>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-gray-400">No tire data available. Simulate some data!</p>
                    )}
                </section>

                {/* Road Condition & Alerts Card */}
                <section className="card p-6 rounded-xl">
                    <h2 className="text-2xl font-semibold mb-4 text-purple-300">Road Condition & Alerts</h2>
                    <div className="bg-gray-800 p-4 rounded-lg shadow-inner mb-4">
                        <p className="text-xl font-medium mb-1">Current Road Condition:</p>
                        <p className="text-3xl font-bold text-indigo-400">{roadCondition}</p>
                    </div>

                    <div className="bg-gray-800 p-4 rounded-lg shadow-inner min-h-[100px] flex items-center justify-center">
                        {alertMessage ? (
                            <div className="text-red-400 text-xl font-semibold text-center animate-pulse">
                                {alertMessage}
                            </div>
                        ) : (
                            <p className="text-green-400 text-xl font-semibold text-center">All systems normal.</p>
                        )}
                    </div>
                </section>
            </main>

            {/* Map Section */}
            <section className="max-w-4xl mx-auto mt-6 card p-6 rounded-xl">
                <h2 className="text-2xl font-semibold mb-4 text-blue-300">Geospatial Data View</h2>
                <div id="mapid" className="z-0"></div> {/* Map container */}
                <p className="text-gray-400 text-sm mt-4">Map centered on Coimbatore. A sample marker indicates a data point.</p>
            </section>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row justify-center items-center gap-4 mt-8">
                <button
                    onClick={simulateNewData}
                    className="btn-primary px-6 py-3 rounded-full text-lg font-semibold text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-50 w-full sm:w-auto"
                >
                    Simulate New Sensor Data
                </button>
                <button
                    onClick={() => generateAndPlayTTS(alertMessage || "All systems normal. No alerts detected.")}
                    className="btn-tts px-6 py-3 rounded-full text-lg font-semibold text-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-opacity-50 w-full sm:w-auto"
                    disabled={loadingTTS}
                >
                    {loadingTTS ? 'Generating Speech...' : 'Read Alert Aloud (TTS)'}
                </button>
                <button
                    onClick={getTireMaintenanceAdvice}
                    className="btn-llm px-6 py-3 rounded-full text-lg font-semibold text-white focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-opacity-50 w-full sm:w-auto"
                    disabled={loadingLLM}
                >
                    {loadingLLM && modalContent.title === 'Tire Maintenance Advice ✨' ? 'Getting Advice...' : 'Get Tire Advice ✨'}
                </button>
                <button
                    onClick={getRoadImpactAnalysis}
                    className="btn-llm px-6 py-3 rounded-full text-lg font-semibold text-white focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-opacity-50 w-full sm:w-auto"
                    disabled={loadingLLM}
                >
                    {loadingLLM && modalContent.title === 'Road Condition Impact Analysis ✨' ? 'Analyzing Impact...' : 'Analyze Road Impact ✨'}
                </button>
            </div>

            {/* Simple Message Box for alerts (replaces alert()) */}
            {alertMessage && (
                <div className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50 modal-overlay">
                    <div className="modal-content p-6 rounded-lg shadow-lg max-w-sm text-center">
                        <h3 className="text-2xl font-bold text-red-400 mb-4">Warning!</h3>
                        <p className="text-lg text-white mb-6">{alertMessage}</p>
                        <button
                            onClick={() => setAlertMessage('')}
                            className="bg-red-600 hover:bg-red-700 text-white font-bold py-2 px-4 rounded-full"
                        >
                            Dismiss
                        </button>
                    </div>
                </div>
            )}

            {/* LLM Content Modal */}
            {showModal && (
                <div className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50 modal-overlay">
                    <div className="modal-content p-6 rounded-lg shadow-lg max-w-lg w-11/12 text-center">
                        <h3 className="text-2xl font-bold text-orange-300 mb-4">{modalContent.title}</h3>
                        {loadingLLM ? (
                            <p className="text-lg text-gray-400 mb-6">Loading...</p>
                        ) : (
                            <p className="text-lg text-white mb-6 whitespace-pre-wrap text-left">{modalContent.text}</p>
                        )}
                        <button
                            onClick={() => setShowModal(false)}
                            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-full"
                        >
                            Close
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default App;
