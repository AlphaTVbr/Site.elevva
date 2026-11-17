<div className="col-span-2">
  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-white/50">
    Fotos
  </span>

  {!d.id ? (
    <p className="text-xs text-white/40">
      Salve o produto para adicionar fotos.
    </p>
  ) : (
    <div className="flex flex-wrap gap-2">
      {current?.images.map((im) => (
        <div
          key={im.id}
          className="relative size-20 overflow-hidden rounded-xl"
        >
          <img
            src={im.url}
            className="h-full w-full object-contain"
            alt=""
          />

          <button
            type="button"
            aria-label="Excluir foto do produto"
            title="Excluir foto"
            disabled={busy}
            className="absolute right-1 top-1 rounded-full bg-black/70 p-1 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={async () => {
              if (!d.id) {
                toast.err('Salve o produto antes de excluir fotos.')
                return
              }

              setBusy(true)
              try {
                await api.deleteProductImage(d.id, im.id)
                await onSaved()
              } catch (error) {
                toast.err(error)
              } finally {
                setBusy(false)
              }
            }}
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      ))}

      <label className="grid size-20 cursor-pointer place-items-center rounded-xl border border-dashed border-white/20 text-white/50 hover:bg-white/5">
        <ImagePlus className="size-6" />
        <input
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => upload(e.target.files)}
        />
      </label>
    </div>
  )}
</div>
