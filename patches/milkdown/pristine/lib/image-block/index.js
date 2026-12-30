import { $ctx, $remark, $nodeSchema, $view } from '@milkdown/utils';
import { visit } from 'unist-util-visit';
import { expectDomTypeError } from '@milkdown/exception';
import DOMPurify from 'dompurify';
import { h, Fragment, defineComponent, ref, createApp, watchEffect } from 'vue';
import clsx from 'clsx';
import { customAlphabet } from 'nanoid';

var __defProp$2 = Object.defineProperty;
var __getOwnPropSymbols$2 = Object.getOwnPropertySymbols;
var __hasOwnProp$2 = Object.prototype.hasOwnProperty;
var __propIsEnum$2 = Object.prototype.propertyIsEnumerable;
var __defNormalProp$2 = (obj, key, value) => key in obj ? __defProp$2(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues$2 = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp$2.call(b, prop))
      __defNormalProp$2(a, prop, b[prop]);
  if (__getOwnPropSymbols$2)
    for (var prop of __getOwnPropSymbols$2(b)) {
      if (__propIsEnum$2.call(b, prop))
        __defNormalProp$2(a, prop, b[prop]);
    }
  return a;
};
function withMeta(plugin, meta) {
  Object.assign(plugin, {
    meta: __spreadValues$2({
      package: "@milkdown/components"
    }, meta)
  });
  return plugin;
}

const defaultImageBlockConfig = {
  imageIcon: "\u{1F30C}",
  captionIcon: "\u{1F4AC}",
  uploadButton: "Upload file",
  confirmButton: "Confirm \u23CE",
  uploadPlaceholderText: "or paste the image link ...",
  captionPlaceholderText: "Image caption",
  onUpload: (file) => Promise.resolve(URL.createObjectURL(file)),
  resizable: true
};
const imageBlockConfig = $ctx(
  defaultImageBlockConfig,
  "imageBlockConfigCtx"
);
withMeta(imageBlockConfig, {
  displayName: "Config<image-block>",
  group: "ImageBlock"
});

function visitImage(ast) {
  return visit(
    ast,
    "paragraph",
    (node, index, parent) => {
      var _a, _b;
      if (((_a = node.children) == null ? void 0 : _a.length) !== 1) return;
      const firstChild = (_b = node.children) == null ? void 0 : _b[0];
      if (!firstChild || firstChild.type !== "image") return;
      const { url, alt, title } = firstChild;
      const newNode = {
        type: "image-block",
        url,
        alt,
        title,
        // Keep the place in the markdown text, so the block can be told
        // apart from the text around it.
        position: node.position
      };
      parent.children.splice(index, 1, newNode);
    }
  );
}
const remarkImageBlockPlugin = $remark(
  "remark-image-block",
  () => () => visitImage
);
withMeta(remarkImageBlockPlugin.plugin, {
  displayName: "Remark<remarkImageBlock>",
  group: "ImageBlock"
});
withMeta(remarkImageBlockPlugin.options, {
  displayName: "RemarkConfig<remarkImageBlock>",
  group: "ImageBlock"
});

const DEFAULT_RATIO = 1;
const WRITTEN_DEFAULT_RATIO = DEFAULT_RATIO.toFixed(2);
const WHOLE_ALT_RATIO = /^\d+\.\d+$/;
const WRITTEN_RATIO = /^\d+\.\d{2}$/;
function formatRatio(ratio) {
  const formatted = ratio.toFixed(2);
  return WRITTEN_RATIO.test(formatted) && Number(formatted) > 0 ? formatted : null;
}
function isDefaultRatio(ratio) {
  const written = formatRatio(ratio);
  return written === null || written === WRITTEN_DEFAULT_RATIO;
}
function parseImageBlockAlt(value) {
  if (WHOLE_ALT_RATIO.test(value)) {
    const written = formatRatio(Number(value));
    return {
      alt: null,
      ratio: written === null ? DEFAULT_RATIO : Number(written)
    };
  }
  const index = value.lastIndexOf("|");
  if (index !== -1) {
    const suffix = value.slice(index + 1);
    if (WRITTEN_RATIO.test(suffix) && formatRatio(Number(suffix)) !== null)
      return { alt: value.slice(0, index), ratio: Number(suffix) };
  }
  return { alt: value, ratio: DEFAULT_RATIO };
}
function serializeImageBlockAlt({ alt, ratio }) {
  var _a;
  const written = (_a = formatRatio(ratio)) != null ? _a : WRITTEN_DEFAULT_RATIO;
  if (alt === null) return written;
  if (written !== WRITTEN_DEFAULT_RATIO) return `${alt}|${written}`;
  return parseImageBlockAlt(alt).alt === alt ? alt : `${alt}|${WRITTEN_DEFAULT_RATIO}`;
}

var __defProp$1 = Object.defineProperty;
var __getOwnPropSymbols$1 = Object.getOwnPropertySymbols;
var __hasOwnProp$1 = Object.prototype.hasOwnProperty;
var __propIsEnum$1 = Object.prototype.propertyIsEnumerable;
var __defNormalProp$1 = (obj, key, value) => key in obj ? __defProp$1(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues$1 = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp$1.call(b, prop))
      __defNormalProp$1(a, prop, b[prop]);
  if (__getOwnPropSymbols$1)
    for (var prop of __getOwnPropSymbols$1(b)) {
      if (__propIsEnum$1.call(b, prop))
        __defNormalProp$1(a, prop, b[prop]);
    }
  return a;
};
const IMAGE_DATA_TYPE = "image-block";
const imageBlockSchema = $nodeSchema("image-block", (ctx) => {
  const resizable = () => !ctx.isInjected(imageBlockConfig.key) || ctx.get(imageBlockConfig.key).resizable !== false;
  return {
    inline: false,
    group: "block",
    selectable: true,
    draggable: true,
    isolating: true,
    marks: "",
    atom: true,
    priority: 100,
    attrs: {
      src: { default: "", validate: "string" },
      alt: { default: null, validate: "string|null" },
      caption: { default: "", validate: "string" },
      ratio: { default: 1, validate: "number" }
    },
    parseDOM: [
      {
        tag: `img[data-type="${IMAGE_DATA_TYPE}"]`,
        getAttrs: (dom) => {
          var _a;
          if (!(dom instanceof HTMLElement)) throw expectDomTypeError(dom);
          return {
            src: dom.getAttribute("src") || "",
            alt: dom.getAttribute("alt"),
            caption: dom.getAttribute("caption") || "",
            ratio: Number((_a = dom.getAttribute("ratio")) != null ? _a : 1)
          };
        }
      }
    ],
    toDOM: (node) => ["img", __spreadValues$1({ "data-type": IMAGE_DATA_TYPE }, node.attrs)],
    parseMarkdown: {
      match: ({ type }) => type === "image-block",
      runner: (state, node, type) => {
        var _a, _b;
        const src = node.url;
        const caption = (_a = node.title) != null ? _a : "";
        const value = (_b = node.alt) != null ? _b : "";
        const { alt, ratio } = resizable() ? parseImageBlockAlt(value) : { alt: value, ratio: 1 };
        state.addNode(type, {
          src,
          alt,
          caption,
          ratio
        });
      }
    },
    toMarkdown: {
      match: (node) => node.type.name === "image-block",
      runner: (state, node) => {
        var _a;
        state.openNode("paragraph");
        state.addNode("image", void 0, void 0, {
          title: node.attrs.caption,
          url: node.attrs.src,
          alt: resizable() ? serializeImageBlockAlt({
            alt: node.attrs.alt,
            ratio: Number.parseFloat(node.attrs.ratio)
          }) : (_a = node.attrs.alt) != null ? _a : ""
        });
        state.closeNode();
      }
    }
  };
});
withMeta(imageBlockSchema.node, {
  displayName: "NodeSchema<image-block>",
  group: "ImageBlock"
});
withMeta(imageBlockSchema.ctx, {
  displayName: "NodeSchemaCtx<image-block>",
  group: "ImageBlock"
});

function createSrcBinder(src, proxyDomURL) {
  let boundSrc;
  return (nodeSrc) => {
    if (nodeSrc === boundSrc) return true;
    if (boundSrc) return false;
    boundSrc = nodeSrc;
    if (!proxyDomURL || !nodeSrc) {
      src.value = nodeSrc;
      return true;
    }
    const proxiedURL = proxyDomURL(nodeSrc);
    if (typeof proxiedURL === "string") {
      src.value = proxiedURL;
      return true;
    }
    proxiedURL.then((url) => {
      src.value = url;
    }).catch((error) => {
      console.error(error);
      src.value = nodeSrc;
    });
    return true;
  };
}

function keepAlive(..._args) {
}

const nanoid = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 8);
function inputId(prefix) {
  return `${prefix}-${nanoid()}`;
}

keepAlive(h);
function Icon({ icon, class: className, onClick }) {
  return /* @__PURE__ */ h(
    "span",
    {
      class: clsx("milkdown-icon", className),
      onPointerdown: onClick,
      onClick: (event) => {
        if (event.detail === 0) onClick == null ? void 0 : onClick(event);
      },
      innerHTML: icon ? DOMPurify.sanitize(icon.trim()) : void 0
    }
  );
}
Icon.props = {
  icon: {
    type: String,
    required: false
  },
  class: {
    type: String,
    required: false
  },
  onClick: {
    type: Function,
    required: false
  }
};

keepAlive(h, Fragment);
const ImageInput = defineComponent({
  props: {
    src: {
      type: Object,
      required: true
    },
    selected: {
      type: Object,
      required: true
    },
    readonly: {
      type: Object,
      required: true
    },
    setLink: {
      type: Function,
      required: true
    },
    imageIcon: {
      type: String,
      required: false
    },
    uploadButton: {
      type: String,
      required: false
    },
    confirmButton: {
      type: String,
      required: false
    },
    uploadPlaceholderText: {
      type: String,
      required: false
    },
    onUpload: {
      type: Function,
      required: true
    },
    onImageLoadError: {
      type: Function,
      required: false
    }
  },
  setup({
    readonly,
    src,
    setLink,
    onUpload,
    imageIcon,
    uploadButton,
    confirmButton,
    uploadPlaceholderText,
    className,
    onImageLoadError
  }) {
    var _a, _b;
    const focusLinkInput = ref(false);
    const linkInputRef = ref();
    const currentLink = ref((_a = src.value) != null ? _a : "");
    const linkId = inputId("milkdown-image-link");
    const fileInputId = inputId("milkdown-image-upload");
    const hidePlaceholder = ref(((_b = src.value) == null ? void 0 : _b.length) !== 0);
    const onEditLink = (e) => {
      const target = e.target;
      const value = target.value;
      hidePlaceholder.value = value.length !== 0;
      currentLink.value = value;
    };
    const onKeydown = (e) => {
      var _a2, _b2;
      if (e.key === "Enter") {
        setLink((_b2 = (_a2 = linkInputRef.value) == null ? void 0 : _a2.value) != null ? _b2 : "");
      }
    };
    const onConfirmLinkInput = () => {
      var _a2, _b2;
      setLink((_b2 = (_a2 = linkInputRef.value) == null ? void 0 : _a2.value) != null ? _b2 : "");
    };
    const onUploadFile = (e) => {
      var _a2;
      const file = (_a2 = e.target.files) == null ? void 0 : _a2[0];
      if (!file) return;
      onUpload(file).then((url) => {
        if (!url) return;
        setLink(url);
        hidePlaceholder.value = true;
      }).catch((err) => {
        console.error("An error occurred while uploading image");
        console.error(err);
      });
    };
    return () => {
      return /* @__PURE__ */ h("div", { class: clsx("image-edit", className) }, /* @__PURE__ */ h(Icon, { icon: imageIcon, class: "image-icon" }), /* @__PURE__ */ h("div", { class: clsx("link-importer", focusLinkInput.value && "focus") }, /* @__PURE__ */ h(
        "input",
        {
          id: linkId,
          ref: linkInputRef,
          draggable: "true",
          onDragstart: (e) => {
            e.preventDefault();
            e.stopPropagation();
          },
          disabled: readonly.value,
          class: "link-input-area",
          value: currentLink.value,
          onInput: onEditLink,
          onKeydown,
          onFocus: () => focusLinkInput.value = true,
          onBlur: () => focusLinkInput.value = false
        }
      ), !hidePlaceholder.value && /* @__PURE__ */ h("div", { class: "placeholder" }, /* @__PURE__ */ h(
        "input",
        {
          disabled: readonly.value,
          class: "hidden",
          id: fileInputId,
          type: "file",
          accept: "image/*",
          onChange: onUploadFile
        }
      ), /* @__PURE__ */ h("label", { class: "uploader", for: fileInputId }, /* @__PURE__ */ h(Icon, { icon: uploadButton })), /* @__PURE__ */ h("span", { class: "text", onClick: () => {
        var _a2;
        return (_a2 = linkInputRef.value) == null ? void 0 : _a2.focus();
      } }, uploadPlaceholderText))), currentLink.value && /* @__PURE__ */ h(Fragment, null, /* @__PURE__ */ h("div", { class: "image-preview" }, /* @__PURE__ */ h(
        "img",
        {
          src: currentLink.value,
          alt: "",
          onError: (e) => Promise.resolve(onImageLoadError == null ? void 0 : onImageLoadError(e)).catch(() => {
          })
        }
      )), /* @__PURE__ */ h("div", { class: "confirm", onClick: () => onConfirmLinkInput() }, /* @__PURE__ */ h(Icon, { icon: confirmButton }))));
    };
  }
});

keepAlive(h, Fragment);
const ImageViewer = defineComponent({
  props: {
    src: {
      type: Object,
      required: true
    },
    alt: {
      type: Object,
      required: true
    },
    caption: {
      type: Object,
      required: true
    },
    ratio: {
      type: Object,
      required: true
    },
    selected: {
      type: Object,
      required: true
    },
    readonly: {
      type: Object,
      required: true
    },
    setAttr: {
      type: Function,
      required: true
    },
    config: {
      type: Object,
      required: true
    }
  },
  setup({ src, alt, caption, ratio, readonly, setAttr, config }) {
    var _a;
    const imageRef = ref();
    const resizeHandle = ref();
    const showCaption = ref(Boolean((_a = caption.value) == null ? void 0 : _a.length));
    const captionId = inputId("milkdown-image-caption");
    const timer = ref(0);
    const onImageLoad = () => {
      var _a2;
      const image = imageRef.value;
      if (!image) return;
      const host = image.closest(".milkdown-image-block");
      if (!host) return;
      let maxWidth = host.getBoundingClientRect().width;
      if (!maxWidth) return;
      if (config.maxWidth && config.maxWidth < maxWidth)
        maxWidth = config.maxWidth;
      const height = image.naturalHeight;
      const width = image.naturalWidth;
      let transformedHeight = width < maxWidth ? height : maxWidth * (height / width);
      if (config.maxHeight && transformedHeight > config.maxHeight)
        transformedHeight = config.maxHeight;
      const scale = config.resizable === false ? 1 : (_a2 = ratio.value) != null ? _a2 : 1;
      const h2 = (transformedHeight * scale).toFixed(2);
      image.dataset.origin = transformedHeight.toFixed(2);
      image.dataset.height = h2;
      image.style.height = `${h2}px`;
      if (config.maxWidth) image.style.maxWidth = `${config.maxWidth}px`;
    };
    const onToggleCaption = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (readonly.value) return;
      showCaption.value = !showCaption.value;
    };
    const onInputCaption = (e) => {
      const target = e.target;
      const value = target.value;
      if (timer.value) window.clearTimeout(timer.value);
      timer.value = window.setTimeout(() => {
        setAttr("caption", value);
      }, 1e3);
    };
    const onBlurCaption = (e) => {
      const target = e.target;
      const value = target.value;
      if (timer.value) {
        window.clearTimeout(timer.value);
        timer.value = 0;
      }
      setAttr("caption", value);
    };
    const onResizeHandlePointerMove = (e) => {
      e.preventDefault();
      const image = imageRef.value;
      if (!image) return;
      const top = image.getBoundingClientRect().top;
      let height = e.clientY - top;
      if (height < 100) height = 100;
      if (config.maxHeight && height > config.maxHeight)
        height = config.maxHeight;
      const h2 = Number(height).toFixed(2);
      image.dataset.height = h2;
      image.style.height = `${h2}px`;
    };
    const onResizeHandlePointerUp = () => {
      window.removeEventListener("pointermove", onResizeHandlePointerMove);
      window.removeEventListener("pointerup", onResizeHandlePointerUp);
      const image = imageRef.value;
      if (!image) return;
      const originHeight = Number(image.dataset.origin);
      const currentHeight = Number(image.dataset.height);
      const ratio2 = Number.parseFloat(
        Number(currentHeight / originHeight).toFixed(2)
      );
      if (Number.isNaN(ratio2)) return;
      setAttr("ratio", ratio2);
    };
    const onResizeHandlePointerDown = (e) => {
      if (readonly.value || config.resizable === false) return;
      e.preventDefault();
      e.stopPropagation();
      window.addEventListener("pointermove", onResizeHandlePointerMove);
      window.addEventListener("pointerup", onResizeHandlePointerUp);
    };
    return () => {
      return /* @__PURE__ */ h(Fragment, null, /* @__PURE__ */ h("div", { class: "image-wrapper" }, /* @__PURE__ */ h("div", { class: "operation" }, /* @__PURE__ */ h("div", { class: "operation-item", onPointerdown: onToggleCaption }, /* @__PURE__ */ h(Icon, { icon: config.captionIcon }))), /* @__PURE__ */ h(
        "img",
        {
          ref: imageRef,
          "data-type": IMAGE_DATA_TYPE,
          onLoad: onImageLoad,
          src: src.value,
          alt: alt.value || caption.value,
          onError: (e) => {
            var _a2;
            return Promise.resolve((_a2 = config.onImageLoadError) == null ? void 0 : _a2.call(config, e)).catch(() => {
            });
          }
        }
      ), config.resizable !== false && /* @__PURE__ */ h(
        "div",
        {
          ref: resizeHandle,
          class: "image-resize-handle",
          onPointerdown: onResizeHandlePointerDown
        }
      )), showCaption.value && /* @__PURE__ */ h(
        "input",
        {
          id: captionId,
          draggable: "true",
          onDragstart: (e) => {
            e.preventDefault();
            e.stopPropagation();
          },
          class: "caption-input",
          placeholder: config == null ? void 0 : config.captionPlaceholderText,
          onInput: onInputCaption,
          onBlur: onBlurCaption,
          value: caption.value
        }
      ));
    };
  }
});

var __defProp = Object.defineProperty;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
keepAlive(h, Fragment);
const MilkdownImageBlock = defineComponent({
  props: {
    src: {
      type: Object,
      required: true
    },
    alt: {
      type: Object,
      required: true
    },
    caption: {
      type: Object,
      required: true
    },
    ratio: {
      type: Object,
      required: true
    },
    selected: {
      type: Object,
      required: true
    },
    readonly: {
      type: Object,
      required: true
    },
    setAttr: {
      type: Function,
      required: true
    },
    config: {
      type: Object,
      required: true
    }
  },
  setup(props) {
    const { src } = props;
    return () => {
      var _a;
      if (!((_a = src.value) == null ? void 0 : _a.length)) {
        return /* @__PURE__ */ h(
          ImageInput,
          {
            src: props.src,
            selected: props.selected,
            readonly: props.readonly,
            setLink: (link) => props.setAttr("src", link),
            imageIcon: props.config.imageIcon,
            uploadButton: props.config.uploadButton,
            confirmButton: props.config.confirmButton,
            uploadPlaceholderText: props.config.uploadPlaceholderText,
            onUpload: props.config.onUpload,
            onImageLoadError: props.config.onImageLoadError
          }
        );
      }
      return /* @__PURE__ */ h(ImageViewer, __spreadValues({}, props));
    };
  }
});

const imageBlockView = $view(
  imageBlockSchema.node,
  (ctx) => {
    return (initialNode, view, getPos) => {
      const src = ref(initialNode.attrs.src);
      const alt = ref(initialNode.attrs.alt);
      const caption = ref(initialNode.attrs.caption);
      const ratio = ref(initialNode.attrs.ratio);
      const selected = ref(false);
      const readonly = ref(!view.editable);
      const setAttr = (attr, value) => {
        if (!view.editable) return;
        const pos = getPos();
        if (pos == null) return;
        const node = view.state.doc.nodeAt(pos);
        if (attr === "ratio" && (node == null ? void 0 : node.attrs.ratio) === value) return;
        const tr = view.state.tr.setNodeAttribute(
          pos,
          attr,
          attr === "src" ? DOMPurify.sanitize(value) : value
        );
        if (attr === "ratio" && (node == null ? void 0 : node.attrs.alt) === "" && !isDefaultRatio(value))
          tr.setNodeAttribute(pos, "alt", null);
        view.dispatch(tr);
      };
      const config = ctx.get(imageBlockConfig.key);
      const app = createApp(MilkdownImageBlock, {
        src,
        alt,
        caption,
        ratio,
        selected,
        readonly,
        setAttr,
        config
      });
      const dom = document.createElement("div");
      dom.className = "milkdown-image-block";
      const disposeSelectedWatcher = watchEffect(() => {
        const isSelected = selected.value;
        if (isSelected) {
          dom.classList.add("selected");
        } else {
          dom.classList.remove("selected");
        }
      });
      const bindSrc = createSrcBinder(src, config.proxyDomURL);
      const bindAttrs = (node) => {
        ratio.value = node.attrs.ratio;
        alt.value = node.attrs.alt;
        caption.value = node.attrs.caption;
        readonly.value = !view.editable;
      };
      bindSrc(initialNode.attrs.src);
      bindAttrs(initialNode);
      app.mount(dom);
      return {
        dom,
        update: (updatedNode) => {
          if (updatedNode.type !== initialNode.type) return false;
          if (!bindSrc(updatedNode.attrs.src)) return false;
          bindAttrs(updatedNode);
          return true;
        },
        stopEvent: (e) => {
          if (e.target instanceof HTMLInputElement) return true;
          return false;
        },
        selectNode: () => {
          selected.value = true;
        },
        deselectNode: () => {
          selected.value = false;
        },
        destroy: () => {
          disposeSelectedWatcher();
          app.unmount();
          dom.remove();
        }
      };
    };
  }
);
withMeta(imageBlockView, {
  displayName: "NodeView<image-block>",
  group: "ImageBlock"
});

const imageBlockComponent = [
  remarkImageBlockPlugin,
  imageBlockSchema,
  imageBlockView,
  imageBlockConfig
].flat();

export { IMAGE_DATA_TYPE, defaultImageBlockConfig, imageBlockComponent, imageBlockConfig, imageBlockSchema, imageBlockView, remarkImageBlockPlugin };
//# sourceMappingURL=index.js.map
