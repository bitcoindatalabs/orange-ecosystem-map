window.toggleClusterFilter = function(clusterId) {
    if (activeClusterFilters.has(clusterId)) {
        activeClusterFilters.delete(clusterId);
    } else {
        activeClusterFilters.add(clusterId);
    }
    applyFilters();
    populateSidebars();
};

// =============================================================================
// CONFIGURATION CONSTANTS
// =============================================================================

const CLUSTER_COLORS = {
    0: '#b4a05a',       // gold/olive
    1: '#a56bb1',       // purple
    2: '#5b9c5b',       // green
    3: '#cc79a7',       // pink/magenta
    4: '#56b4e9',       // light blue
    5: '#e69f00',       // orange
    6: '#009e73',       // teal
    7: '#d55e00',       // rust
    8: '#0072b2',       // dark blue
    9: '#f0e442',       // yellow
    10: '#b4a05a',
    11: '#a56bb1',
    12: '#5b9c5b',
    13: '#cc79a7',
    14: '#56b4e9',
    DEFAULT: '#999999'  // gray
};

const TIMING = {
    ZOOM_ANIMATION: 300,
    LAYOUT_AUTO_STOP: 5000,
    TOOLTIP_OFFSET: 10
};

// =============================================================================
// GLOBAL STATE
// =============================================================================

let currentRenderer = null;
let currentGraph = null;
let currentLayoutManager = null;
let selectedNode = null;
let hoveredNode = null;
let hoveredEdge = null;
let currentGroupingMode = 'semantic'; // 'semantic' or 'network'
let isAnimating = false;

// Track if layout is running
let isLayoutRunning = false;

// Search/Filter state
let searchQuery = '';
let fuse = null;
let activeClusterFilters = new Set();
let allClusters = new Set();
let filtersInitialized = false;

window.toggleClusterFilter = function(clusterId) {
    if (activeClusterFilters.has(clusterId)) {
        activeClusterFilters.delete(clusterId);
    } else {
        activeClusterFilters.add(clusterId);
    }
    applyFilters();
    populateSidebars();
};

window.checkAllClusters = function() {
    activeClusterFilters = new Set(allClusters);
    applyFilters();
    populateSidebars();
};

window.uncheckAllClusters = function() {
    activeClusterFilters.clear();
    applyFilters();
    populateSidebars();
};

window.switchGroupingMode = function(mode) {
    if (mode === currentGroupingMode) return;
    currentGroupingMode = mode;
    
    // Update URL without reloading page
    const url = new URL(window.location);
    url.searchParams.set('mode', mode);
    window.history.replaceState({}, '', url);
    
    // Update UI toggle buttons
    document.getElementById('btn-semantic-view').classList.toggle('active', mode === 'semantic');
    document.getElementById('btn-network-view').classList.toggle('active', mode === 'network');
    
    // Update node positions and clusters
    if (currentGraph) {
        currentGraph.forEachNode((node, attrs) => {
            const newX = mode === 'semantic' ? attrs.semantic_x : attrs.network_x;
            const newY = mode === 'semantic' ? attrs.semantic_y : attrs.network_y;
            const newCluster = mode === 'semantic' ? attrs.semantic_cluster : attrs.network_cluster;
            const newClusterName = mode === 'semantic' ? attrs.semantic_cluster_name : attrs.network_cluster_name;

            currentGraph.setNodeAttribute(node, 'cluster', newCluster);
            currentGraph.setNodeAttribute(node, 'cluster_name', newClusterName);
            currentGraph.setNodeAttribute(node, 'target_x', newX);
            currentGraph.setNodeAttribute(node, 'target_y', newY);
            
            // Recompute color based on new cluster
            currentGraph.setNodeAttribute(node, 'color', getNodeColor({cluster: newCluster}));
        });
        
        // Reset filters when switching modes
        filtersInitialized = false;
        
        if (currentRenderer) {
            // Animate positions
            isAnimating = true;
            
            // Collect target states for animation
            const targetStates = {};
            currentGraph.forEachNode((node, attrs) => {
                targetStates[node] = { x: attrs.target_x, y: attrs.target_y };
            });
            
            // Temporarily hide cluster labels during animation
            document.getElementById('cluster-labels-container').style.opacity = '0';
            document.getElementById('cluster-boundaries').style.opacity = '0';
            
            // Animate node positions smoothly
            const duration = 600; // ms
            const startTime = performance.now();
            
            // Store starting positions
            const startPositions = {};
            currentGraph.forEachNode((node, attrs) => {
                startPositions[node] = { x: attrs.x, y: attrs.y };
            });
            
            const animate = (time) => {
                const progress = Math.min((time - startTime) / duration, 1);
                // Ease out cubic
                const ease = 1 - Math.pow(1 - progress, 3);
                
                currentGraph.forEachNode((node, attrs) => {
                    const startX = startPositions[node].x;
                    const startY = startPositions[node].y;
                    const targetX = attrs.target_x;
                    const targetY = attrs.target_y;
                    
                    // Handle edge cases where data might be missing
                    if (startX !== undefined && targetX !== undefined) {
                        const currentX = startX + (targetX - startX) * ease;
                        const currentY = startY + (targetY - startY) * ease;
                        
                        currentGraph.setNodeAttribute(node, 'x', currentX);
                        currentGraph.setNodeAttribute(node, 'y', currentY);
                    }
                });
                
                currentRenderer.refresh();
                
                if (progress < 1) {
                    requestAnimationFrame(animate);
                } else {
                    // Snap to final positions
                    currentGraph.forEachNode((node, attrs) => {
                        if (attrs.target_x !== undefined) {
                            currentGraph.setNodeAttribute(node, 'x', attrs.target_x);
                            currentGraph.setNodeAttribute(node, 'y', attrs.target_y);
                        }
                    });
                    
                    populateSidebars();
                    applyFilters();
                    
                    updateClusterLabels();
                    document.getElementById('cluster-labels-container').style.opacity = '1';
                    document.getElementById('cluster-boundaries').style.opacity = '1';
                    isAnimating = false;
                    currentRenderer.refresh();
                }
            };
            
            requestAnimationFrame(animate);
        }
    }
};


// =============================================================================
// DATA PROCESSING UTILITIES
// =============================================================================

function calculateStats(nodes, edges) {
    const starCounts = nodes.map(n => n.stargazers_count || 0).sort((a,b) => a-b);
    const edgeWeights = edges.map(e => e.weight || 0).sort((a,b) => a-b);
    
    return {
        nodes: {
            min: starCounts[0] || 0,
            max: starCounts[starCounts.length-1] || 1,
            count: nodes.length
        },
        edges: {
            min: edgeWeights[0] || 0,
            max: edgeWeights[edgeWeights.length-1] || 1,
            count: edges.length
        }
    };
}

function getStringColor(str) {
    if (!str) return CLUSTER_COLORS.DEFAULT;
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    const colorIndex = Math.abs(hash) % 15;
    return CLUSTER_COLORS[colorIndex];
}

function getNodeColor(attrs) {
    const cluster = attrs.cluster;
    if (cluster === undefined || cluster === null) return CLUSTER_COLORS.DEFAULT;
    const colorIndex = cluster % 15;
    return CLUSTER_COLORS[colorIndex] || CLUSTER_COLORS.DEFAULT;
}

function getNodeSize(stars, maxStars) {
    const minSize = 2.5;
    const maxSize = 25;
    if (!stars || !maxStars) return minSize;
    
    // Cap the max reference stars to 20,000 to prevent the single 90k mega-outlier 
    // (bitcoin/bitcoin) from mathematically squashing the size of every other repo.
    const referenceMax = Math.min(maxStars, 20000);
    const cappedStars = Math.min(stars, referenceMax);
    
    // Square root scale is much better for bubble charts to represent area
    const normalized = Math.sqrt(Math.max(cappedStars, 0)) / Math.sqrt(Math.max(referenceMax, 1));
    return minSize + normalized * (maxSize - minSize);
}

function getEdgeWidth(weight, maxWeight) {
    const minWidth = 0.5;
    const maxWidth = 4;
    if (!weight || !maxWeight) return minWidth;
    // Logarithmic scale for weights
    const normalized = Math.log(Math.max(weight, 1)) / Math.log(Math.max(maxWeight, 2));
    return minWidth + normalized * (maxWidth - minWidth);
}

// Convex Hull Implementation (Monotone Chain)
function monotoneChainConvexHull(points) {
    if (points.length <= 2) return points;
    const sorted = [...points].sort((a, b) => a.x === b.x ? a.y - b.y : a.x - b.x);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    for (let i = 0; i < sorted.length; i++) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], sorted[i]) <= 0) {
            lower.pop();
        }
        lower.push(sorted[i]);
    }
    const upper = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], sorted[i]) <= 0) {
            upper.pop();
        }
        upper.push(sorted[i]);
    }
    upper.pop();
    lower.pop();
    return lower.concat(upper);
}

// Expand hull outward from centroid by 'padding' pixels
function expandHull(hull, padding) {
    if (hull.length < 3) return hull;
    let cx = 0, cy = 0;
    hull.forEach(p => { cx += p.x; cy += p.y; });
    cx /= hull.length;
    cy /= hull.length;
    return hull.map(p => {
        const dx = p.x - cx;
        const dy = p.y - cy;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        return { x: p.x + (dx / dist) * padding, y: p.y + (dy / dist) * padding };
    });
}

// Chaikin's corner-cutting: smooth a polygon by iteratively cutting corners.
// iterations=3 gives a smooth spline-like curve.
function smoothHull(points, iterations = 3) {
    if (points.length < 3) return points;
    let pts = points;
    for (let iter = 0; iter < iterations; iter++) {
        const result = [];
        const n = pts.length;
        for (let i = 0; i < n; i++) {
            const p0 = pts[i];
            const p1 = pts[(i + 1) % n];
            result.push({ x: 0.75 * p0.x + 0.25 * p1.x, y: 0.75 * p0.y + 0.25 * p1.y });
            result.push({ x: 0.25 * p0.x + 0.75 * p1.x, y: 0.25 * p0.y + 0.75 * p1.y });
        }
        pts = result;
    }
    return pts;
}

// =============================================================================
// MAIN INITIALIZATION
// =============================================================================

async function initVisualization() {
    const graphContainer = document.getElementById('graph-container');
    const loadingIndicator = document.getElementById('loading-indicator');
    
    loadingIndicator.style.display = 'block';

    try {
        const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.protocol === 'file:';
        const dataUrl = isLocal 
            ? 'output/graph_export.json' 
            : 'https://raw.githubusercontent.com/bitcoindatalabs/orange-eco-data/main/output/graph_export.json';
        
        // Fetch Data
        const response = await fetch(dataUrl);
        const graphData = await response.json();
        
        const nodesData = graphData.nodes || [];
        const edgesData = graphData.edges || [];

        console.log(`Loaded ${nodesData.length} nodes and ${edgesData.length} edges.`);
        
        if (window.Fuse) {
            fuse = new Fuse(nodesData, {
                keys: [
                    { name: 'id', weight: 2.0 },
                    { name: 'name', weight: 1.5 },
                    { name: 'dev_usernames', weight: 1.2 },
                    { name: 'owner', weight: 1.0 },
                    { name: 'language', weight: 1.0 },
                    { name: 'cluster_name', weight: 0.8 },
                    { name: 'repo_type', weight: 0.8 },
                    { name: 'layer', weight: 0.5 },
                    { name: 'description', weight: 0.3 }
                ],
                threshold: 0.2,
                ignoreLocation: true,
                useExtendedSearch: true
            });
        }
        
        const stats = calculateStats(nodesData, edgesData);
        
        // 2. Build Graphology Instance
        const graph = new graphology.Graph({ multi: false, allowSelfLoops: false });
        
        // Add Nodes
        nodesData.forEach(node => {
            // Filter out empty/null IDs
            if (!node.id) return;
            
            const attrs = {
                label: node.name || node.id,
                size: getNodeSize(node.stargazers_count, stats.nodes.max),
                
                // Keep original data for UI
                description: node.description,
                layer: node.layer,
                repo_type: node.repo_type,
                cluster: node.cluster,
                cluster_name: node.cluster_name || 'Unknown',
                owner: node.owner,
                stargazers_count: node.stargazers_count || 0,
                forks_count: node.forks_count || 0,
                language: node.language,
                updated_at: node.updated_at,
                pushed_at: node.pushed_at,
                created_at: node.created_at,
                latest_release_date: node.latest_release_date,
                total_downloads: node.total_downloads || 0,
                code_contributors: node.code_contributors || 0,
                recent_code_contributors: node.recent_code_contributors || 0,
                bus_factor_tier: node.bus_factor_tier,
                review_culture_ratio: node.review_culture_ratio,
                code_reviewers: node.code_reviewers || 0,
                issue_participants: node.issue_participants || 0,
                unique_stargazers: node.unique_stargazers || 0,
                unique_forkers: node.unique_forkers || 0,
                devs: node.devs || [], // Raw user IDs
                dev_usernames: node.dev_usernames || [],
                
                // Use pre-calculated positions
                x: node.x,
                y: node.y,
                
                // Dual layout data
                semantic_x: node.semantic_x,
                semantic_y: node.semantic_y,
                semantic_cluster: node.semantic_cluster,
                semantic_cluster_name: node.semantic_cluster_name,
                network_x: node.network_x,
                network_y: node.network_y,
                network_cluster: node.network_cluster,
                network_cluster_name: node.network_cluster_name,
                
                // Visibility state
                hidden: false
            };
            
            attrs.color = getNodeColor(attrs);
            graph.addNode(node.id, attrs);
        });
        
        // Add Edges
        edgesData.forEach(edge => {
            if (!edge.source || !edge.target || !graph.hasNode(edge.source) || !graph.hasNode(edge.target)) return;
            
            // Graphology doesn't allow duplicate edges by default if multi: false, 
            // so we skip if it already exists (could happen with undirected conceptually)
            if (!graph.hasEdge(edge.source, edge.target)) {
                graph.addEdge(edge.source, edge.target, {
                    weight: edge.weight || 0,
                    size: getEdgeWidth(edge.weight, stats.edges.max),
                    color: 'rgba(0, 0, 0, 0.1)', // Subtle white for dark background
                    
                    // Original metrics
                    metrics: edge.metrics,
                    
                    // Visibility state
                    hidden: false
                });
            }
        });
        
        currentGraph = graph;
        updateNetworkSummary();
        
        // 3. Initialize Sigma.js
        loadingIndicator.style.display = 'none';
        
        currentRenderer = new Sigma(graph, graphContainer, {
            renderEdgeLabels: false,
            defaultEdgeType: 'line',
            labelFont: 'Segoe UI',
            labelSize: 12,
            labelWeight: '500',
            labelColor: { color: '#333333' }, // Dark text for light background
            nodeReducer: (node, data) => {
                const res = { ...data };
                
                // If a node is selected, dim nodes that aren't neighbors
                if (selectedNode && selectedNode !== node && !graph.hasEdge(selectedNode, node) && !graph.hasEdge(node, selectedNode)) {
                    res.color = '#e2e8f0'; // Translucent for dark mode
                    res.zIndex = 0;
                } else if (selectedNode === node) {
                    res.highlighted = true;
                    res.zIndex = 2;
                }
                
                // If hovered, highlight
                if (hoveredNode === node) {
                    res.highlighted = true;
                    res.zIndex = 2;
                }
                
                // Handle hidden state from filters
                if (res.hidden) {
                    res.color = 'transparent';
                    res.label = '';
                    res.size = 0;
                }
                
                return res;
            },
            edgeReducer: (edge, data) => {
                const res = { ...data };
                
                const [source, target] = graph.extremities(edge);
                
                const originalSize = res.size;
                
                // By default, hide all edges to prevent the hairball effect
                res.hidden = true;
                res.size = 0;
                res.color = 'rgba(0,0,0,0)';
                res.zIndex = 0;
                
                const isConnectedToSelected = selectedNode && (source === selectedNode || target === selectedNode);
                const isConnectedToHovered = hoveredNode && (source === hoveredNode || target === hoveredNode);
                
                // If hovered node, highlight edges connected to it
                if (isConnectedToHovered) {
                    res.hidden = false;
                    res.color = 'rgba(247, 147, 26, 0.6)'; // Softer Bitcoin Orange
                    res.size = originalSize * 1.2; // Slightly thicker than default but less jarring
                    res.zIndex = 2;
                } 
                // If a node is selected, highlight its connections
                else if (isConnectedToSelected) {
                    res.hidden = false;
                    res.color = 'rgba(247, 147, 26, 0.35)'; // Lighter Bitcoin Orange for selected connections
                    res.size = Math.max(originalSize * 0.8, 0.5); // Narrower
                    res.zIndex = 1;
                }
                // P2: In Network mode, show intra-cluster edges as subtle whispers (3% opacity).
                // This reveals connective tissue without triggering the hairball effect.
                // Only applied in Network mode — in Semantic mode, edges have no semantic meaning.
                else if (currentGroupingMode === 'network' && !selectedNode && !hoveredNode) {
                    const srcCluster = graph.getNodeAttribute(source, 'cluster');
                    const tgtCluster = graph.getNodeAttribute(target, 'cluster');
                    if (srcCluster !== undefined && srcCluster === tgtCluster) {
                        res.hidden = false;
                        res.color = 'rgba(42, 51, 66, 0.04)'; // BDL --secondary at 4% opacity
                        res.size = Math.max(originalSize * 0.4, 0.3);
                        res.zIndex = 0;
                    }
                }
                
                // Handle hidden state from filters
                if (res.hidden || graph.getNodeAttribute(source, 'hidden') || graph.getNodeAttribute(target, 'hidden')) {
                    res.color = 'transparent';
                    res.size = 0;
                }
                
                return res;
            }
        });
        
        // 4. Setup Interactions
        setupInteractions();
        populateSidebars();
        
        // 5. Final render step
        
        currentRenderer.on('afterRender', () => {
            if (!isAnimating) {
                updateClusterLabels();
            }
        });
        
        currentRenderer.refresh();
        
        // 6. Check URL for specific mode
        const urlParams = new URLSearchParams(window.location.search);
        const urlMode = urlParams.get('mode');
        if (urlMode === 'network' && currentGroupingMode !== 'network') {
            // Delay slightly to let initial render settle
            setTimeout(() => {
                switchGroupingMode('network');
            }, 100);
        }
        
    } catch (error) {
        console.error("Error initializing visualization:", error);
        loadingIndicator.innerHTML = `<i class="fas fa-exclamation-triangle" style="font-size: 32px; color: #F87171; margin-bottom: 12px;"></i><div style="color: #F87171;">Failed to load data: ${error.message}</div>`;
    }
}

// =============================================================================
// UI INTERACTIONS & EVENT HANDLERS
// =============================================================================


function populateSidebars() {
    if (!currentGraph) return;
    const clusters = {};
    
    currentGraph.forEachNode((node, attrs) => {
        // Collect clusters
        if (attrs.cluster !== undefined && attrs.cluster !== null) {
            if (!clusters[attrs.cluster]) {
                clusters[attrs.cluster] = { 
                    name: attrs.cluster_name || `Cluster ${attrs.cluster}`, 
                    count: 0
                };
            }
            clusters[attrs.cluster].count++;
        }
    });
    
    // Initialize filters on first run or when switching modes
    if (!filtersInitialized) {
        allClusters.clear();
        Object.keys(clusters).forEach(id => allClusters.add(parseInt(id)));
        activeClusterFilters = new Set(allClusters);
        filtersInitialized = true;
    }

    // Get max counts for bar charts
    const maxClusterCount = Math.max(...Object.values(clusters).map(c => c.count), 1);

    // Populate Clusters Accordion
    const clustersContent = document.getElementById('clusters-list');
    if (clustersContent) {
        let html = '';
        Object.keys(clusters)
            .filter(clusterId => clusters[clusterId].count >= 3)
            .sort((a,b) => clusters[b].count - clusters[a].count)
            .forEach(clusterId => {
            const cluster = clusters[clusterId];
            const color = getNodeColor({cluster: parseInt(clusterId)});
            const isSelected = activeClusterFilters.has(parseInt(clusterId));
            const barWidth = (cluster.count / maxClusterCount) * 100;
            const circleStyle = isSelected ? `background-color: ${color};` : `border: 2px solid ${color};`;
            
            html += `
                <div class="list-item ${!isSelected ? 'dimmed' : ''}" onclick="window.toggleClusterFilter(${clusterId})">
                    <div class="cluster-circle" style="${circleStyle}"></div>
                    <div class="list-content-wrapper">
                        <div class="list-label" style="font-size: 13px;">${cluster.name}</div>
                        <div class="list-bar" style="width: ${barWidth}%;"></div>
                    </div>
                </div>
            `;
        });
        clustersContent.innerHTML = html;
    }
}

function setupInteractions() {
    // Accordion Toggle Logic
    const accordions = document.querySelectorAll('.accordion-header');
    accordions.forEach(acc => {
        acc.addEventListener('click', function() {
            this.parentElement.classList.toggle('active');
            const content = this.nextElementSibling;
            const icon = this.querySelector('.accordion-arrow');
            if (content.style.display === 'block' || content.style.display === '') {
                content.style.display = 'none';
                icon.classList.remove('fa-chevron-up');
                icon.classList.add('fa-chevron-down');
            } else {
                content.style.display = 'block';
                icon.classList.remove('fa-chevron-down');
                icon.classList.add('fa-chevron-up');
            }
        });
    });

    // 1. Zoom Controls
    document.getElementById('zoom-in').addEventListener('click', () => {
        if (!currentRenderer) return;
        currentRenderer.getCamera().animatedZoom({ duration: TIMING.ZOOM_ANIMATION });
    });
    
    document.getElementById('zoom-out').addEventListener('click', () => {
        if (!currentRenderer) return;
        currentRenderer.getCamera().animatedUnzoom({ duration: TIMING.ZOOM_ANIMATION });
    });
    
    document.getElementById('reset-view').addEventListener('click', () => {
        if (!currentRenderer) return;
        currentRenderer.getCamera().animatedReset({ duration: TIMING.ZOOM_ANIMATION });
        selectedNode = null;
        openNodeDetails(null);
        activeClusterFilters = new Set(allClusters);
        searchQuery = '';
        const searchInput = document.getElementById('search-input');
        if (searchInput) searchInput.value = '';
        applyFilters();
        populateSidebars();
        currentRenderer.refresh();
    });
    
    const backBtn = document.getElementById('back-to-main');
    if (backBtn) {
        backBtn.addEventListener('click', () => {
            selectedNode = null;
            openNodeDetails(null);
            currentRenderer.refresh();
        });
    }
    
    // 2. Mouse Events on Graph
    currentRenderer.on('enterNode', (e) => {
        hoveredNode = e.node;
        showTooltip(e.node, e.event.original.clientX, e.event.original.clientY);
        currentRenderer.refresh();
        document.body.style.cursor = 'pointer';
    });
    
    currentRenderer.on('leaveNode', () => {
        hoveredNode = null;
        hideTooltip();
        currentRenderer.refresh();
        document.body.style.cursor = 'default';
    });
    
    currentRenderer.on('clickNode', (e) => {
        selectedNode = e.node;
        openNodeDetails(e.node);
        
        // Pan camera to node
        const pos = currentRenderer.getNodeDisplayData(e.node);
        if (pos) {
            currentRenderer.getCamera().animate(
                { x: pos.x, y: pos.y, ratio: 0.5 },
                { duration: TIMING.ZOOM_ANIMATION }
            );
        }
        
        currentRenderer.refresh();
    });
    
    currentRenderer.on('clickStage', () => {
        selectedNode = null;
        openNodeDetails(null);
        currentRenderer.refresh();
    });
    
    // 3. Search
    const searchInput = document.getElementById('search-input');
    searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value.toLowerCase();
        applyFilters();
    });
}

function applyFilters() {
    if (!currentGraph || !currentRenderer) return;
    
    let searchMatches = null;
    if (searchQuery.length > 0 && fuse) {
        const results = fuse.search(searchQuery);
        searchMatches = new Set(results.map(r => r.item.id));
    }
    
    currentGraph.forEachNode((node, attrs) => {
        let isHidden = false;
        
        // Filter by Search
        if (searchMatches !== null && !searchMatches.has(node)) {
            isHidden = true;
        }
        
        // Filter by active cluster
        if (attrs.cluster !== undefined && attrs.cluster !== null) {
            if (!activeClusterFilters.has(attrs.cluster)) {
                isHidden = true;
            }
        }
        
        currentGraph.setNodeAttribute(node, 'hidden', isHidden);
    });
    
    updateNetworkSummary();
    currentRenderer.refresh();
}

function updateClusterLabels() {
    if (!currentGraph || !currentRenderer) return;
    
    const container = document.getElementById('cluster-labels-container');
    const svgContainer = document.getElementById('cluster-boundaries');
    if (!container || !svgContainer) return;
    
    // Group nodes based on current grouping mode
    const groups = {};
    
    currentGraph.forEachNode((node, attrs) => {
        if (attrs.hidden) return;
        
        let groupId, groupName;
        if (currentGroupingMode === 'repo_type') {
            groupId = attrs.repo_type || 'Unknown';
            groupName = groupId;
        } else {
            if (attrs.cluster === undefined || attrs.cluster === null) return;
            groupId = attrs.cluster;
            groupName = attrs.cluster_name || `Cluster ${attrs.cluster}`;
        }
        
        if (!groups[groupId]) {
            groups[groupId] = { 
                name: groupName, 
                nodes: [],
                devs: new Set()
            };
        }
        groups[groupId].nodes.push(attrs);
        if (attrs.devs) {
            attrs.devs.forEach(d => groups[groupId].devs.add(d));
        }
    });
    
    container.innerHTML = '';
    svgContainer.innerHTML = '';
    
    Object.keys(groups).forEach(groupId => {
        const group = groups[groupId];
        if (group.nodes.length < 3) return; // Need at least 3 nodes for a polygon
        
        const nodeCount = group.nodes.length;
        const isLargeCluster = nodeCount >= 15;
        
        // Convert node positions to screen coordinates
        const viewportPoints = group.nodes.map(n => currentRenderer.graphToViewport({ x: n.x, y: n.y }));
        
        // Calculate Convex Hull, then expand + smooth it with Chaikin's algorithm
        const rawHull = monotoneChainConvexHull(viewportPoints);
        // Expand the hull outward by ~18px to give nodes breathing room inside the boundary
        const expandedHull = expandHull(rawHull, 18);
        // Smooth the corners: 3 iterations creates a soft, organic spline curve
        const hull = smoothHull(expandedHull, 3);
        
        if (hull.length > 2) {
            // Calculate label position from the un-smoothed, un-expanded raw hull
            // (more stable centroid than the smoothed cloud)
            let cx = 0;
            let minY = Infinity;
            for(let p of rawHull) { 
                cx += p.x; 
                if (p.y < minY) minY = p.y;
            }
            cx /= rawHull.length;
            
            // Shift up from the topmost node to position outside the cluster
            let cy = minY - 36;

            const color = currentGroupingMode === 'repo_type' ? getStringColor(groupId) : getNodeColor({cluster: parseInt(groupId)});
            
            // Build smooth SVG path from Chaikin-smoothed points
            let pathD = `M ${hull[0].x} ${hull[0].y}`;
            for (let i = 1; i < hull.length; i++) {
                pathD += ` L ${hull[i].x} ${hull[i].y}`;
            }
            pathD += ' Z';
            
            const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
            path.setAttribute("d", pathD);
            path.setAttribute("fill", color);
            path.setAttribute("stroke-linejoin", "round");
            path.setAttribute("stroke-linecap", "round");

            // P1: Conditional boundary rendering based on cluster size.
            // Large clusters (≥15 repos): dense enough to define their own territory.
            //   → Fill only, no stroke. The color cloud is its own boundary.
            // Small clusters (<15 repos): need a visible stroke to feel intentional.
            //   → Soft solid stroke (no dash) + slightly more visible fill.
            if (isLargeCluster) {
                path.setAttribute("fill-opacity", "0.05");
                path.setAttribute("stroke", "none");
                path.setAttribute("stroke-width", "0");
            } else {
                path.setAttribute("fill-opacity", "0.06");
                path.setAttribute("stroke", color);
                path.setAttribute("stroke-width", "1.5");
                path.setAttribute("stroke-opacity", "0.25");
                // No stroke-dasharray: solid soft stroke instead of dashed
            }

            svgContainer.appendChild(path);
            
            // Draw Text Label
            const el = document.createElement('div');
            el.className = 'cluster-label-overlay';
            el.style.left = `${cx}px`;
            el.style.top = `${cy}px`;
            
            // Scale gently based on camera zoom so it doesn't overpower repo names
            const camera = currentRenderer.getCamera();
            const scale = Math.max(0.7, Math.min(1.2, Math.pow(1 / camera.ratio, 0.5)));
            el.style.transform = `translate(-50%, -100%) scale(${scale})`;
            el.style.transformOrigin = 'bottom center';
            
            if (camera.ratio > 2.5) {
                el.style.opacity = '0';
            } else {
                el.style.opacity = '1';
            }
            
            // P0-A: Cluster label text uses BDL --text-primary (#2A3342) for legibility.
            // The colored dot already communicates which cluster this is — the text
            // doesn't need to repeat the color signal. Light cluster colors (#f0e442,
            // #56b4e9) failed WCAG AA contrast against white; this fixes that.
            el.innerHTML = `
                <div class="cluster-label-header">
                    <div class="cluster-label-icon" style="background-color: ${color}"></div>
                    <div class="cluster-label-text">${group.name}</div>
                </div>
                <div class="cluster-label-stats">
                    ${group.nodes.length} repos &nbsp;&middot;&nbsp; ${group.devs.size.toLocaleString()} devs
                </div>
            `;
            
            container.appendChild(el);
        }
    });
}

// =============================================================================
// UI UPDATES
// =============================================================================

function showTooltip(nodeId, x, y) {
    if (!currentGraph) return;
    const attrs = currentGraph.getNodeAttributes(nodeId);
    
    const tooltip = document.getElementById('tooltip');
    
    const formatNumber = (num) => (num || 0).toLocaleString();
    const freshness = attrs.latest_release_date 
        ? new Date(attrs.latest_release_date).toLocaleDateString()
        : (attrs.pushed_at ? new Date(attrs.pushed_at).toLocaleDateString() : (attrs.updated_at ? new Date(attrs.updated_at).toLocaleDateString() : 'N/A'));
    
    tooltip.innerHTML = `
        <div class="tooltip-header" style="color: ${attrs.color}">${attrs.label}</div>
        <div class="tooltip-layer">${attrs.repo_type || attrs.layer || 'Unknown'}</div>
        ${attrs.description ? `<div style="margin-bottom: 8px; font-size: 12px; font-style: italic; color: #9CA3AF; max-width: 280px; word-wrap: break-word;">${attrs.description.length > 100 ? attrs.description.substring(0, 100) + '...' : attrs.description}</div>` : ''}
        
        <div class="tooltip-metric">
            <span class="tooltip-metric-label">The Pulse:</span>
            <span class="tooltip-metric-value">${formatNumber(attrs.recent_code_contributors)} / ${formatNumber(attrs.code_contributors)} (recent/total)</span>
        </div>
        <div class="tooltip-metric">
            <span class="tooltip-metric-label">Traction:</span>
            <span class="tooltip-metric-value">${formatNumber(attrs.stargazers_count)} <i class="fas fa-star" style="color:#FBBF24;"></i> &nbsp; ${formatNumber(attrs.forks_count)} <i class="fas fa-code-branch" style="color:#9CA3AF;"></i></span>
        </div>
        <div class="tooltip-metric">
            <span class="tooltip-metric-label">Health:</span>
            <span class="health-badge health-${attrs.bus_factor_tier ? attrs.bus_factor_tier.toLowerCase().replace(/[^a-z0-9]/g, '-') : 'unknown'}">${attrs.bus_factor_tier || 'Unknown'}</span>
        </div>
        <div class="tooltip-metric">
            <span class="tooltip-metric-label">Code Freshness:</span>
            <span class="tooltip-metric-value">${freshness}</span>
        </div>
    `;
    
    tooltip.style.display = 'block';
    
    // Position tooltip using CSS transform offset
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
}

function hideTooltip() {
    const tooltip = document.getElementById('tooltip');
    tooltip.style.display = 'none';
}

function openNodeDetails(nodeId) {
    const sidebarMain = document.getElementById('sidebar-main');
    const sidebarDetails = document.getElementById('sidebar-details');
    const content = document.getElementById('node-details-content');
    
    if (!nodeId || !currentGraph) {
        sidebarMain.style.display = 'flex';
        sidebarDetails.style.display = 'none';
        return;
    }
    
    const attrs = currentGraph.getNodeAttributes(nodeId);
    
    const updatedStr = attrs.pushed_at ? new Date(attrs.pushed_at).toLocaleDateString() : (attrs.updated_at ? new Date(attrs.updated_at).toLocaleDateString() : 'Unknown');
    const createdStr = attrs.created_at ? new Date(attrs.created_at).toLocaleDateString() : 'Unknown';
    
    const reviewRatio = attrs.review_culture_ratio || 0;
    const reviewRatioColor = reviewRatio >= 1.0 ? '#10B981' : (reviewRatio < 0.3 ? '#EF4444' : '#F59E0B');
    
    // Ecosystem Overlap logic
    const relatedHtml = [];
    if (currentGraph) {
        const edges = currentGraph.edges(nodeId);
        const related = [];
        edges.forEach(edgeId => {
            const edgeAttrs = currentGraph.getEdgeAttributes(edgeId);
            const extremities = currentGraph.extremities(edgeId);
            const targetId = extremities[0] === nodeId ? extremities[1] : extremities[0];
            related.push({ targetId, weight: edgeAttrs.weight || 0 });
        });
        related.sort((a, b) => b.weight - a.weight);
        
        const topRelated = related.slice(0, 5);
        if (topRelated.length > 0) {
            topRelated.forEach(rel => {
                const tAttrs = currentGraph.getNodeAttributes(rel.targetId);
                relatedHtml.push(`<div class="overlap-repo-link" onclick="window.panToNode('${rel.targetId}')"><span>${tAttrs.label}</span><span style="color: var(--text-secondary);"><i class="fas fa-users" style="font-size: 10px; margin-right: 4px;"></i>${Math.round(rel.weight)}</span></div>`);
            });
        } else {
            relatedHtml.push('<div style="color: var(--text-secondary); font-size: 13px;">No direct overlaps detected.</div>');
        }
    }
    
    const devsHtml = (attrs.dev_usernames && attrs.dev_usernames.length > 0) 
        ? attrs.dev_usernames.map(u => `<span class="dev-tag">${u}</span>`).join('')
        : '<span style="color: var(--text-secondary); font-size: 13px;">No contributor details available.</span>';
    
    const downloadsHtml = attrs.total_downloads > 0 
        ? `<div style="margin-bottom: 20px;"><span style="color: var(--text-secondary);"><i class="fas fa-download"></i> Total Downloads:</span> <span style="font-weight: 600;">${attrs.total_downloads.toLocaleString()}</span></div>` 
        : '';

    content.innerHTML = `
        <div class="info-title" style="color: ${attrs.color}; border-bottom-color: ${attrs.color}40; font-family: var(--bdl-font-serif); font-size: 20px; letter-spacing: -0.01em;">
            ${attrs.label}
        </div>
        <div class="info-content">
            <div style="margin-bottom: 16px; font-size: 14px;">
                <span class="badge" style="background: ${attrs.color}20; color: ${attrs.color};">${attrs.layer || 'Unknown Layer'}</span>
                <span class="badge" style="background: #374151; color: #D1D5DB;">${attrs.language || 'N/A'}</span>
            </div>
            ${attrs.description ? `<div style="margin-bottom: 20px; font-style: italic; color: var(--text-secondary); line-height: 1.4;">"${attrs.description}"</div>` : ''}
            
            <div style="margin-bottom: ${attrs.total_downloads > 0 ? '8px' : '20px'}; display: flex; justify-content: space-between; font-size: 13px;">
                <div><span style="color: var(--text-secondary);"><i class="fas fa-calendar-alt"></i> Created:</span> <span style="font-weight: 500;">${createdStr}</span></div>
                <div><span style="color: var(--text-secondary);"><i class="fas fa-code-branch"></i> Last Push:</span> <span style="font-weight: 500;">${updatedStr}</span></div>
            </div>
            ${downloadsHtml}
            
            <h4 style="margin-bottom: 10px; color: var(--text-primary); border-bottom: 1px solid var(--border); padding-bottom: 4px;">The Contributor Funnel</h4>
            <div class="contributor-funnel" style="margin-bottom: 8px;">
                <div class="funnel-stat">
                    <div class="funnel-val">${(attrs.code_contributors || 0).toLocaleString()}</div>
                    <div class="funnel-label" title="Users who pushed code or opened PRs">Code Devs*</div>
                </div>
                <div class="funnel-stat">
                    <div class="funnel-val">${(attrs.code_reviewers || 0).toLocaleString()}</div>
                    <div class="funnel-label" title="Users who reviewed PRs">PR Reviewers*</div>
                </div>
                <div class="funnel-stat">
                    <div class="funnel-val">${(attrs.issue_participants || 0).toLocaleString()}</div>
                    <div class="funnel-label" title="Users who opened or commented on issues">Issue Actors*</div>
                </div>
                <div class="funnel-stat">
                    <div class="funnel-val">${((attrs.stargazers_count || 0) + (attrs.forks_count || 0)).toLocaleString()}</div>
                    <div class="funnel-label" title="All-time stars and forks">Stars & Forks</div>
                </div>
            </div>
            <div style="font-size: 10px; color: var(--text-secondary); text-align: right; margin-bottom: 20px; font-style: italic;">
                * Unique active users (Jan 2020 - Jul 2026)
            </div>
            
            <h4 style="margin-bottom: 10px; color: var(--text-primary); border-bottom: 1px solid var(--border); padding-bottom: 4px;">Security & Culture</h4>
            <div style="margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
                <span style="color: var(--text-secondary); border-bottom: 1px dotted var(--text-secondary); cursor: help;" title="Ratio of active PR reviewers to total code contributors">Review Culture Ratio:</span> 
                <span class="health-badge" style="background: ${reviewRatioColor}20; color: ${reviewRatioColor}; border: 1px solid ${reviewRatioColor}40;">${reviewRatio.toFixed(2)}</span>
            </div>
            <div style="margin-bottom: 24px; display: flex; justify-content: space-between; align-items: center;">
                <span style="color: var(--text-secondary); border-bottom: 1px dotted var(--text-secondary); cursor: help;" title="Risk assessment based on active code contributors (Critical < 3, Fragile < 5, Moderate < 10, Healthy 10+)">Bus Factor Tier:</span> 
                <span class="health-badge health-${attrs.bus_factor_tier ? attrs.bus_factor_tier.toLowerCase().replace(/[^a-z0-9]/g, '-') : 'unknown'}">${attrs.bus_factor_tier || 'N/A'}</span>
            </div>
            
            <details style="margin-bottom: 12px; background: var(--bg-primary); border-radius: 6px; border: 1px solid var(--border-subtle);">
                <summary style="padding: 10px 12px; cursor: pointer; font-weight: 500; user-select: none; color: var(--text-primary);">
                    <i class="fas fa-users" style="width: 20px; color: var(--text-secondary);"></i> The People
                </summary>
                <div class="dev-list-scrollable" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-wrap: wrap; gap: 6px;">
                    ${devsHtml}
                </div>
            </details>
            
            <details style="margin-bottom: 24px; background: var(--bg-primary); border-radius: 6px; border: 1px solid var(--border-subtle);">
                <summary style="padding: 10px 12px; cursor: pointer; font-weight: 500; user-select: none; color: var(--text-primary);">
                    <i class="fas fa-project-diagram" style="width: 20px; color: var(--text-secondary);"></i> Ecosystem Overlap
                </summary>
                <div style="padding: 12px; border-top: 1px solid var(--border-subtle);">
                    <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 10px; font-style: italic;">Top repos by shared contributors</div>
                    ${relatedHtml.join('')}
                </div>
            </details>
            
            <div style="margin-top: 24px; display: flex; justify-content: center;">
                <a href="https://github.com/${nodeId}" target="_blank" rel="noopener noreferrer" class="btn-ghost" style="width: 100%; text-align: center;">
                    <i class="fab fa-github" style="margin-right: 6px;"></i> View on GitHub <i class="fas fa-external-link-alt" style="font-size: 10px; margin-left: 4px;"></i>
                </a>
            </div>
        </div>
    `;
    
    sidebarMain.style.display = 'none';
    sidebarDetails.style.display = 'flex';
}

function updateNetworkSummary() {
    if (!currentGraph) return;
    
    let visibleNodes = 0;
    let totalNodes = currentGraph.order;
    let allDevs = new Set();
    
    currentGraph.forEachNode((node, attrs) => {
        if (!attrs.hidden) {
            visibleNodes++;
            if (attrs.devs) attrs.devs.forEach(d => allDevs.add(d));
        }
    });
    
    const nodePct = ((visibleNodes / totalNodes) * 100).toFixed(1);
    
    const nodeCountEl = document.getElementById('summary-nodes-count');
    const nodeVisEl = document.getElementById('summary-nodes-visible');
    const devsCountEl = document.getElementById('summary-devs-count');
    
    if (nodeCountEl) nodeCountEl.textContent = visibleNodes.toLocaleString();
    if (devsCountEl) devsCountEl.textContent = allDevs.size.toLocaleString();
    if (nodeVisEl) {
        nodeVisEl.textContent = visibleNodes < totalNodes ? `(of ${totalNodes.toLocaleString()} total)` : '';
    }
}

// =============================================================================
// BOOTSTRAP
// =============================================================================

document.addEventListener('DOMContentLoaded', () => {
    initVisualization();
});
