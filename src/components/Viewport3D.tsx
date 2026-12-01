import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { VRM } from '@pixiv/three-vrm';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Grid3x3,
  Move3d,
  RotateCcw,
  Tag,
} from 'lucide-react';
import type { AuxiliaryBoneInfo, BoneMappingEntry, Vec3 } from '../types/vrm2pmx';

export type CameraPreset = 'front' | 'back' | 'left' | 'right' | 'reset';
export type BoneEditMode = 'select' | 'gizmo' | 'pickOnMesh';

interface Viewport3DProps {
  vrm: VRM | null;
  meshes: THREE.Mesh[];
  mappings: BoneMappingEntry[];
  auxiliaryBones: AuxiliaryBoneInfo[];
  selectedBoneId: string | null;
  editMode: BoneEditMode;
  wireframe: boolean;
  showVRMSkeleton: boolean;
  showPMXSkeleton: boolean;
  showBoneNames: boolean;
  skeletonMerged: boolean;
  mergedSkeletonHelper: THREE.SkeletonHelper | null;
  hideEditGizmos?: boolean;
  isAnimatingPose?: boolean;
  renderSignal?: number;
  onAnimationTick?: (timeSec: number) => void;
  cameraPresetTrigger: { preset: CameraPreset; seq: number } | null;
  onSelectBone: (boneId: string | null) => void;
  onBonePositionChange: (boneId: string, pos: Vec3) => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onToggleWireframe: () => void;
  onToggleVRMSkeleton: () => void;
  onTogglePMXSkeleton: () => void;
  onToggleBoneNames: () => void;
  onSetEditMode: (mode: BoneEditMode) => void;
  onDropVRMFile: (file: File) => void;
}

interface ProjectedLabel {
  id: string;
  pmxName: string;
  arabicLabel: string;
  x: number;
  y: number;
  selected: boolean;
  status: BoneMappingEntry['status'];
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  vrm,
  meshes,
  meshes: _meshes,
  mappings,
  auxiliaryBones,
  selectedBoneId,
  editMode,
  wireframe,
  showVRMSkeleton,
  showPMXSkeleton,
  showBoneNames,
  skeletonMerged,
  mergedSkeletonHelper,
  hideEditGizmos = false,
  isAnimatingPose = false,
  renderSignal = 0,
  onAnimationTick,
  cameraPresetTrigger,
  onSelectBone,
  onBonePositionChange,
  onCameraPreset,
  onToggleWireframe,
  onToggleVRMSkeleton,
  onTogglePMXSkeleton,
  onToggleBoneNames,
  onSetEditMode,
  onDropVRMFile,
}) => {
  void _meshes;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([]);

  // Latest props in refs for stable single-mount WebGL lifecycle
  const callbacksRef = useRef({
    onSelectBone,
    onBonePositionChange,
    onAnimationTick,
  });
  callbacksRef.current = { onSelectBone, onBonePositionChange, onAnimationTick };

  const stateRef = useRef({
    mappings,
    auxiliaryBones,
    selectedBoneId,
    editMode,
    showBoneNames,
    meshes,
    isAnimatingPose,
  });
  stateRef.current = {
    mappings,
    auxiliaryBones,
    selectedBoneId,
    editMode,
    showBoneNames,
    meshes,
    isAnimatingPose,
  };

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    orbit: OrbitControls;
    transform: TransformControls;
    gizmoProxy: THREE.Object3D;
    pmxOverlayGroup: THREE.Group;
    jointMeshes: Map<string, THREE.Mesh>;
    vrmRootGroup: THREE.Group;
    vrmSkeletonHelper: THREE.SkeletonHelper | null;
    mergedHelperGroup: THREE.Group;
    requestRender: () => void;
    cameraTargetGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null;
    isSoftwareGl: boolean;
  } | null>(null);

  // Mount WebGLRenderer once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 300);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f1318);
    scene.fog = new THREE.FogExp2(0x0f1318, 0.045);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 100);
    camera.position.set(0, 1.15, 2.85);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Studio environment reflection
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // 3-point warm/cool studio lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 1.55);
    keyLight.position.set(2.2, 3.4, 2.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -1.6;
      keyLight.shadow.camera.right = 1.6;
      keyLight.shadow.camera.top = 2.4;
      keyLight.shadow.camera.bottom = -0.4;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.75);
    rimLight.position.set(-2.0, 2.0, -2.5);
    scene.add(rimLight);

    // Studio floor grid & radial contact shadow disc
    const grid = new THREE.GridHelper(6, 24, 0x334155, 0x1e293b);
    grid.position.y = 0;
    scene.add(grid);

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d')!;
    const grad = sCtx.createRadialGradient(64, 64, 4, 64, 64, 60);
    grad.addColorStop(0, 'rgba(0,0,0,0.55)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 128, 128);
    const contactTex = new THREE.CanvasTexture(shadowCanvas);
    const contactDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.65, 32),
      new THREE.MeshBasicMaterial({
        map: contactTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    contactDisc.rotation.x = -Math.PI / 2;
    contactDisc.position.y = 0.005;
    scene.add(contactDisc);

    // Groups
    const vrmRootGroup = new THREE.Group();
    scene.add(vrmRootGroup);

    const mergedHelperGroup = new THREE.Group();
    scene.add(mergedHelperGroup);

    const pmxOverlayGroup = new THREE.Group();
    scene.add(pmxOverlayGroup);

    // OrbitControls
    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.set(0, 0.9, 0);
    orbit.enableDamping = !isSoftwareGl;
    orbit.dampingFactor = 0.08;
    orbit.minDistance = 0.4;
    orbit.maxDistance = 8.0;
    orbit.update();

    // TransformControls for interactive bone joint dragging
    const gizmoProxy = new THREE.Object3D();
    scene.add(gizmoProxy);

    const transform = new TransformControls(camera, renderer.domElement);
    transform.setMode('translate');
    transform.setSize(0.45);
    const gizmoHelper = transform.getHelper();
    scene.add(gizmoHelper);

    // On-demand render scheduler (with software-WebGL afterDraw fence)
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const updateProjectedLabels = () => {
      if (!stateRef.current.showBoneNames) {
        setProjectedLabels([]);
        return;
      }
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;

      const tmpV = new THREE.Vector3();
      const next: ProjectedLabel[] = [];
      for (const m of stateRef.current.mappings) {
        if (!m.visible || m.isFinger) continue;
        tmpV.set(m.position[0], m.position[1], m.position[2]).project(camera);
        if (tmpV.z > 1) continue;
        const sx = ((tmpV.x + 1) / 2) * w;
        const sy = ((-tmpV.y + 1) / 2) * h;
        if (sx < 0 || sx > w || sy < 0 || sy > h) continue;
        next.push({
          id: m.id,
          pmxName: m.pmxName,
          arabicLabel: m.arabicLabel,
          x: sx,
          y: sy,
          selected: m.id === stateRef.current.selectedBoneId,
          status: m.status,
        });
      }
      setProjectedLabels(next);
    };

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    let lastTickTime = performance.now();
    const animStartTime = performance.now();
    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.1, (now - lastTickTime) / 1000);
        lastTickTime = now;

        if (stateRef.current.isAnimatingPose && callbacksRef.current.onAnimationTick) {
          callbacksRef.current.onAnimationTick((now - animStartTime) / 1000);
          renderDirty = true;
        }

        // Handle smooth camera preset transitions
        const refObj = sceneRefs.current;
        if (refObj?.cameraTargetGoal) {
          const goal = refObj.cameraTargetGoal;
          if (isSoftwareGl) {
            camera.position.copy(goal.pos);
            orbit.target.copy(goal.target);
            refObj.cameraTargetGoal = null;
          } else {
            const k = 1 - Math.exp(-10 * dt);
            camera.position.lerp(goal.pos, k);
            orbit.target.lerp(goal.target, k);
            if (
              camera.position.distanceTo(goal.pos) < 0.005 &&
              orbit.target.distanceTo(goal.target) < 0.005
            ) {
              camera.position.copy(goal.pos);
              orbit.target.copy(goal.target);
              refObj.cameraTargetGoal = null;
            } else {
              renderDirty = true;
            }
          }
        }

        orbit.update();
        renderer.render(scene, camera);
        updateProjectedLabels();

        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    orbit.addEventListener('change', () => requestRender());
    orbit.addEventListener('start', () => {
      if (sceneRefs.current) sceneRefs.current.cameraTargetGoal = null;
    });

    transform.addEventListener('dragging-changed', (event) => {
      orbit.enabled = !(event as { value: boolean }).value;
      requestRender();
    });

    transform.addEventListener('objectChange', () => {
      const selId = stateRef.current.selectedBoneId;
      if (selId && transform.object === gizmoProxy) {
        callbacksRef.current.onBonePositionChange(selId, [
          Number(gizmoProxy.position.x.toFixed(4)),
          Number(gizmoProxy.position.y.toFixed(4)),
          Number(gizmoProxy.position.z.toFixed(4)),
        ]);
      }
      requestRender();
    });

    // Pointer click raycasting for selecting bone joints OR placing a bone on the mesh
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownXY = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownXY = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const moveDist = Math.hypot(
        e.clientX - pointerDownXY.x,
        e.clientY - pointerDownXY.y,
      );
      if (moveDist > 5) return; // Was an orbit/pan drag, not a click

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const currentRef = sceneRefs.current;
      if (!currentRef) return;

      // 1. If in pickOnMesh mode and a bone is selected, place bone on mesh surface
      if (
        stateRef.current.editMode === 'pickOnMesh' &&
        stateRef.current.selectedBoneId &&
        stateRef.current.meshes.length > 0
      ) {
        const meshHits = raycaster.intersectObjects(stateRef.current.meshes, false);
        if (meshHits.length > 0) {
          const hit = meshHits[0].point;
          callbacksRef.current.onBonePositionChange(stateRef.current.selectedBoneId, [
            Number(hit.x.toFixed(4)),
            Number(hit.y.toFixed(4)),
            Number(hit.z.toFixed(4)),
          ]);
          return;
        }
      }

      // 2. Otherwise check bone joint spheres
      const jointObjects = Array.from(currentRef.jointMeshes.values());
      if (jointObjects.length > 0) {
        const hits = raycaster.intersectObjects(jointObjects, false);
        if (hits.length > 0) {
          const boneId = hits[0].object.userData.boneId as string | undefined;
          if (boneId) {
            callbacksRef.current.onSelectBone(boneId);
            return;
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 200);
      const h = Math.max(container.clientHeight, 200);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    sceneRefs.current = {
      scene,
      camera,
      renderer,
      orbit,
      transform,
      gizmoProxy,
      pmxOverlayGroup,
      jointMeshes: new Map(),
      vrmRootGroup,
      vrmSkeletonHelper: null,
      mergedHelperGroup,
      requestRender,
      cameraTargetGoal: null,
      isSoftwareGl,
    };

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      transform.dispose();
      orbit.dispose();
      contactTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRefs.current = null;
    };
  }, []);

  // Sync VRM Scene & original VRM SkeletonHelper
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    refs.vrmRootGroup.clear();
    if (refs.vrmSkeletonHelper) {
      refs.scene.remove(refs.vrmSkeletonHelper);
      refs.vrmSkeletonHelper.dispose();
      refs.vrmSkeletonHelper = null;
    }

    if (vrm) {
      refs.vrmRootGroup.add(vrm.scene);
      const helper = new THREE.SkeletonHelper(vrm.scene);
      (helper.material as THREE.LineBasicMaterial).color.setHex(0x94a3b8);
      (helper.material as THREE.LineBasicMaterial).depthTest = false;
      helper.renderOrder = 5;
      helper.visible = showVRMSkeleton && !skeletonMerged;
      refs.scene.add(helper);
      refs.vrmSkeletonHelper = helper;

      // Frame camera cleanly around imported model with room above bottom dock
      const box = new THREE.Box3().setFromObject(vrm.scene);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const dist = Math.max(size.y * 1.75, 2.2);
        const lookY = center.y - size.y * 0.06;
        refs.camera.position.set(0, lookY + size.y * 0.06, dist);
        refs.orbit.target.set(center.x, lookY, center.z);
        refs.orbit.update();
      }
    }
    refs.requestRender();
  }, [vrm]);

  // Toggle VRM Skeleton visibility & Wireframe mode
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    if (refs.vrmSkeletonHelper) {
      refs.vrmSkeletonHelper.visible = showVRMSkeleton && !skeletonMerged;
    }

    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if ('wireframe' in m) {
          (m as THREE.MeshStandardMaterial).wireframe = wireframe;
          m.needsUpdate = true;
        }
      }
    }
    refs.requestRender();
  }, [showVRMSkeleton, wireframe, meshes, skeletonMerged]);

  // Sync merged PMX Three.js SkeletonHelper when skeleton is merged
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    refs.mergedHelperGroup.clear();
    if (mergedSkeletonHelper && skeletonMerged && showPMXSkeleton) {
      refs.mergedHelperGroup.add(mergedSkeletonHelper);
    }
    refs.requestRender();
  }, [mergedSkeletonHelper, skeletonMerged, showPMXSkeleton]);

  // Rebuild interactive PMX bone joints & bone connector lines whenever mappings or selection change
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    // Clear previous overlay meshes/geometries
    while (refs.pmxOverlayGroup.children.length > 0) {
      const child = refs.pmxOverlayGroup.children[0];
      refs.pmxOverlayGroup.remove(child);
      if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
    }
    refs.jointMeshes.clear();

    if (!showPMXSkeleton || hideEditGizmos || mappings.length === 0) {
      refs.transform.detach();
      refs.transform.getHelper().visible = false;
      refs.requestRender();
      return;
    }

    const byId = new Map(mappings.map((m) => [m.id, m]));
    const sphereGeom = new THREE.SphereGeometry(0.017, 12, 10);
    const ikGeom = new THREE.OctahedronGeometry(0.025, 0);

    const linePositions: number[] = [];
    const lineColors: number[] = [];

    const shouldDisplayBone = (m: BoneMappingEntry) => {
      if (!m.visible) return false;
      if (m.id === selectedBoneId) return true;
      if (!m.required && m.status === 'missing' && !m.forceCreate) return false;
      return true;
    };

    for (const m of mappings) {
      if (!shouldDisplayBone(m)) continue;
      const isSelected = m.id === selectedBoneId;

      const colorHex = isSelected
        ? 0x38bdf8
        : m.isIKControl
          ? 0xa855f7
          : m.status === 'detected'
            ? 0x10b981
            : m.status === 'verify'
              ? 0xf59e0b
              : 0xef4444;

      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        depthTest: false,
      });

      const joint = new THREE.Mesh(m.isIKControl ? ikGeom : sphereGeom, mat);
      joint.position.set(m.position[0], m.position[1], m.position[2]);
      joint.scale.setScalar(isSelected ? 1.55 : m.isFinger ? 0.65 : 1.0);
      joint.renderOrder = isSelected ? 20 : 12;
      joint.userData.boneId = m.id;
      refs.pmxOverlayGroup.add(joint);
      refs.jointMeshes.set(m.id, joint);

      if (m.parentId && byId.has(m.parentId)) {
        const parent = byId.get(m.parentId)!;
        if (shouldDisplayBone(parent)) {
          linePositions.push(
            parent.position[0],
            parent.position[1],
            parent.position[2],
            m.position[0],
            m.position[1],
            m.position[2],
          );
          const c = new THREE.Color(isSelected ? 0x38bdf8 : m.isIKControl ? 0xa855f7 : 0x34d399);
          lineColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
        }
      }
    }

    // Auxiliary hair/accessory bones
    for (const aux of auxiliaryBones) {
      const parent = byId.get(aux.parentPmxId);
      if (parent) {
        linePositions.push(
          parent.position[0],
          parent.position[1],
          parent.position[2],
          aux.position[0],
          aux.position[1],
          aux.position[2],
        );
        lineColors.push(0.95, 0.7, 0.25, 0.95, 0.7, 0.25);
      }
    }

    if (linePositions.length > 0) {
      const lineGeom = new THREE.BufferGeometry();
      lineGeom.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(linePositions, 3),
      );
      lineGeom.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(lineColors, 3),
      );
      const lineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        depthTest: false,
        transparent: true,
        opacity: 0.85,
      });
      const lines = new THREE.LineSegments(lineGeom, lineMat);
      lines.renderOrder = 10;
      refs.pmxOverlayGroup.add(lines);
    }

    // Attach TransformControls gizmo if editing selected bone
    const selected = selectedBoneId ? byId.get(selectedBoneId) : null;
    if (selected && editMode === 'gizmo') {
      refs.gizmoProxy.position.set(
        selected.position[0],
        selected.position[1],
        selected.position[2],
      );
      refs.transform.attach(refs.gizmoProxy);
      refs.transform.getHelper().visible = true;
    } else {
      refs.transform.detach();
      refs.transform.getHelper().visible = false;
    }

    refs.requestRender();
  }, [mappings, auxiliaryBones, selectedBoneId, showPMXSkeleton, hideEditGizmos, editMode]);

  // Camera Preset handler
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !cameraPresetTrigger) return;

    const target = new THREE.Vector3(0, 0.9, 0);
    let dist = 2.6;
    if (vrm) {
      const box = new THREE.Box3().setFromObject(vrm.scene);
      if (!box.isEmpty()) {
        box.getCenter(target);
        const size = box.getSize(new THREE.Vector3());
        dist = Math.max(size.y * 1.55, 1.8);
      }
    }

    const pos = new THREE.Vector3();
    switch (cameraPresetTrigger.preset) {
      case 'front':
        pos.set(target.x, target.y + 0.06, target.z + dist);
        break;
      case 'back':
        pos.set(target.x, target.y + 0.06, target.z - dist);
        break;
      case 'left':
        // Character's own LEFT is +X
        pos.set(target.x + dist, target.y + 0.06, target.z);
        break;
      case 'right':
        // Character's own RIGHT is -X
        pos.set(target.x - dist, target.y + 0.06, target.z);
        break;
      case 'reset':
      default:
        pos.set(target.x + dist * 0.25, target.y + 0.12, target.z + dist);
        break;
    }

    refs.cameraTargetGoal = { pos, target };
    refs.requestRender();
  }, [cameraPresetTrigger, vrm]);

  // Trigger label projection / pose / animation render updates
  useEffect(() => {
    sceneRefs.current?.requestRender();
  }, [showBoneNames, renderSignal, isAnimatingPose]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onDropVRMFile(file);
  };

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#0f1318] select-none"
      data-testid="viewport-3d"
      data-has-model={vrm ? 'true' : 'false'}
      data-merged={skeletonMerged ? 'true' : 'false'}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Dedicated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Bone Names Projected Overlay */}
      {showBoneNames && projectedLabels.length > 0 && (
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          {projectedLabels.map((lbl) => (
            <div
              key={lbl.id}
              style={{
                transform: `translate(${lbl.x}px, ${lbl.y}px) translate(-50%, -130%)`,
              }}
              className={`absolute top-0 left-0 px-1.5 py-0.5 rounded text-[10px] leading-tight whitespace-nowrap border ${
                lbl.selected
                  ? 'bg-sky-600/95 text-white border-sky-300 font-semibold z-20'
                  : 'bg-[#12171e]/90 text-slate-200 border-white/15 z-10'
              }`}
            >
              <span>{lbl.pmxName}</span>
              <span className="text-slate-400 mx-1">·</span>
              <span className="text-slate-300">{lbl.arabicLabel}</span>
            </div>
          ))}
        </div>
      )}

      {/* Placement Mode Banner when picking on mesh */}
      {editMode === 'pickOnMesh' && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-lg bg-amber-950/95 border border-amber-500/40 text-amber-100 text-xs flex items-center gap-3">
          <Crosshair className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            {selectedBoneId
              ? 'انقر مباشرة على سطح الشخصية لتحديد موضع العظمة المختارة'
              : 'اختر عظمة من القائمة الجانبية أولاً ثم انقر على الشخصية لتحديد موضعها'}
          </span>
          <button
            type="button"
            onClick={() => onSetEditMode('gizmo')}
            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 whitespace-nowrap"
          >
            إلغاء
          </button>
        </div>
      )}

      {/* Empty State / Drag Drop Guide */}
      {!vrm && !contextLost && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="max-w-md mx-4 p-6 rounded-xl bg-[#161b22]/95 border border-white/10 text-center space-y-3 pointer-events-auto">
            <h2 className="text-lg font-bold text-slate-100 font-display">
              منطقة العرض ثلاثي الأبعاد
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              اسحب وأفلت ملف <span className="font-mono-num text-sky-400">.vrm</span> هنا
              أو استخدم زر <span className="text-sky-400 font-medium">تحميل شخصية VRM</span> من الشريط العلوي، أو جرّب النموذج التجريبي الجاهز لاختبار التحويل فوراً.
            </p>
            <div className="text-xs text-slate-400 pt-1">
              يدعم VRM 0.x و VRM 1.0 · معالجة محلية بالكامل داخل المتصفح
            </div>
          </div>
        </div>
      )}

      {isDragOver && (
        <div className="absolute inset-0 z-30 bg-sky-950/60 border-2 border-dashed border-sky-400 flex items-center justify-center pointer-events-none">
          <div className="px-6 py-4 rounded-xl bg-[#161b22] border border-sky-400 text-sky-200 font-semibold">
            أفلت ملف VRM هنا لاستيراده
          </div>
        </div>
      )}

      {contextLost && (
        <div className="absolute inset-0 z-30 bg-[#0f1318] flex items-center justify-center text-rose-300 text-sm">
          تم فقدان سياق WebGL مؤقتاً — جاري إعادة التهيئة...
        </div>
      )}

      {/* Unified Collapsible Bottom Viewport Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          aria-label={dockCollapsed ? 'إظهار أدوات الكاميرا' : 'إخفاء أدوات الكاميرا'}
          className="mb-1 px-3 py-1 rounded-t-md bg-[#161b22] border border-b-0 border-white/10 text-[11px] text-slate-300 hover:text-white flex items-center gap-1.5 whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{dockCollapsed ? 'أدوات العرض والكاميرا' : 'إخفاء الشريط'}</span>
        </button>

        {!dockCollapsed && (
          <div className="flex flex-wrap lg:flex-nowrap items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#161b22]/95 border border-white/12 shadow-lg">
            {/* Camera Views */}
            <div className="flex items-center gap-0.5 pl-1.5 border-l border-white/10">
              <Camera className="w-3.5 h-3.5 text-slate-400 ml-1 shrink-0" />
              {(
                [
                  ['front', 'أمام'],
                  ['back', 'خلف'],
                  ['left', 'يسار'],
                  ['right', 'يمين'],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onCameraPreset(preset)}
                  className="px-2 py-1 rounded text-[11px] text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onCameraPreset('reset')}
                title="إعادة تعيين الكاميرا"
                className="px-2 py-1 rounded text-[11px] text-slate-300 hover:bg-white/10 flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>إعادة تعيين</span>
              </button>
            </div>

            {/* Display Toggles */}
            <div className="flex items-center gap-0.5 pl-1.5 border-l border-white/10">
              <button
                type="button"
                onClick={onToggleWireframe}
                aria-pressed={wireframe}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  wireframe
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Grid3x3 className="w-3 h-3" />
                <span>أسلاك</span>
              </button>
              <button
                type="button"
                onClick={onToggleVRMSkeleton}
                aria-pressed={showVRMSkeleton}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  showVRMSkeleton
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:bg-white/10'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>هيكل VRM</span>
              </button>
              <button
                type="button"
                onClick={onTogglePMXSkeleton}
                aria-pressed={showPMXSkeleton}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  showPMXSkeleton
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-400 hover:bg-white/10'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>هيكل PMX</span>
              </button>
              <button
                type="button"
                onClick={onToggleBoneNames}
                aria-pressed={showBoneNames}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  showBoneNames
                    ? 'bg-sky-700 text-white'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Tag className="w-3 h-3" />
                <span>الأسماء</span>
              </button>
            </div>

            {/* Placement Interaction Mode */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onSetEditMode(editMode === 'gizmo' ? 'select' : 'gizmo')}
                aria-pressed={editMode === 'gizmo'}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  editMode === 'gizmo'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Move3d className="w-3 h-3" />
                <span>تحريك</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetEditMode(editMode === 'pickOnMesh' ? 'select' : 'pickOnMesh')
                }
                aria-pressed={editMode === 'pickOnMesh'}
                className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 whitespace-nowrap transition-colors ${
                  editMode === 'pickOnMesh'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Crosshair className="w-3 h-3" />
                <span>نقر</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
