// pqwasm exposes the two primitives with no JS implementation: go-fn-dsa's
// FN-DSA-512 (FIPS 206 draft) and gouroboros's vendored LaV-128-FS VRF.
// Build: GOOS=js GOARCH=wasm go build -ldflags='-s -w' -o pqgo.wasm .
package main

import (
	"bytes"
	"syscall/js"

	"github.com/blinklabs-io/gouroboros/internal/lav"
	"github.com/pornin/go-fn-dsa/fndsa"
)

func argBytes(args []js.Value, i int) []byte {
	if i >= len(args) {
		return nil
	}
	a := args[i]
	if a.Type() != js.TypeObject {
		return nil
	}
	n := a.Get("length").Int()
	b := make([]byte, n)
	if n > 0 {
		if js.CopyBytesToGo(b, a) != n {
			return nil
		}
	}
	return b
}

func retBytes(b []byte) js.Value {
	a := js.Global().Get("Uint8Array").New(len(b))
	if len(b) > 0 {
		js.CopyBytesToJS(a, b)
	}
	return a
}

func seed32(b []byte) (s [32]byte, ok bool) {
	if len(b) != 32 {
		return s, false
	}
	copy(s[:], b)
	return s, true
}

func main() {
	api := js.Global().Get("Object").New()

	api.Set("fndsaPublicKey", js.FuncOf(func(this js.Value, args []js.Value) any {
		seed := argBytes(args, 0)
		if len(seed) != 32 {
			return js.Null()
		}
		_, vk, err := fndsa.KeyGen(9, bytes.NewReader(seed))
		if err != nil {
			return js.Null()
		}
		return retBytes(vk)
	}))

	api.Set("fndsaSign", js.FuncOf(func(this js.Value, args []js.Value) any {
		seed := argBytes(args, 0)
		msg := argBytes(args, 1)
		if len(seed) != 32 || msg == nil {
			return js.Null()
		}
		sk, _, err := fndsa.KeyGen(9, bytes.NewReader(seed))
		if err != nil {
			return js.Null()
		}
		sig, err := fndsa.Sign(nil, sk, fndsa.DOMAIN_NONE, 0, msg)
		if err != nil {
			return js.Null()
		}
		return retBytes(sig)
	}))

	api.Set("fndsaVerify", js.FuncOf(func(this js.Value, args []js.Value) any {
		pk := argBytes(args, 0)
		msg := argBytes(args, 1)
		sig := argBytes(args, 2)
		if len(pk) != 897 || len(sig) != 666 || msg == nil {
			return false
		}
		return fndsa.Verify(pk, fndsa.DOMAIN_NONE, 0, msg, sig)
	}))

	api.Set("lavPublicKey", js.FuncOf(func(this js.Value, args []js.Value) any {
		ps, ok1 := seed32(argBytes(args, 0))
		ks, ok2 := seed32(argBytes(args, 1))
		if !ok1 || !ok2 {
			return js.Null()
		}
		pp := lav.NewPublicParams(ps)
		sk := pp.NewProvingKey(ks)
		if sk == nil || sk.VerifyingKey() == nil {
			return js.Null()
		}
		return retBytes(sk.VerifyingKey().Bytes())
	}))

	api.Set("lavProve", js.FuncOf(func(this js.Value, args []js.Value) any {
		ps, ok1 := seed32(argBytes(args, 0))
		ks, ok2 := seed32(argBytes(args, 1))
		msg := argBytes(args, 2)
		coins := argBytes(args, 3)
		if !ok1 || !ok2 || msg == nil || len(coins) != 32 {
			return js.Null()
		}
		sk := lav.NewPublicParams(ps).NewProvingKey(ks)
		if sk == nil {
			return js.Null()
		}
		value, proof, err := sk.ProveWithRand(bytes.NewReader(coins), msg)
		if err != nil {
			return js.Null()
		}
		out := js.Global().Get("Object").New()
		out.Set("output", retBytes(value.Bytes()))
		out.Set("proof", retBytes(proof.Bytes()))
		return out
	}))

	api.Set("lavVerify", js.FuncOf(func(this js.Value, args []js.Value) any {
		ps, ok := seed32(argBytes(args, 0))
		pk := argBytes(args, 1)
		msg := argBytes(args, 2)
		output := argBytes(args, 3)
		proofBytes := argBytes(args, 4)
		if !ok || pk == nil || msg == nil || output == nil || proofBytes == nil {
			return false
		}
		pp := lav.NewPublicParams(ps)
		vk, err := pp.ParseVerifyingKey(pk)
		if err != nil {
			return false
		}
		value, err := lav.ParseOutput(output)
		if err != nil {
			return false
		}
		proof, err := lav.ParseProof(proofBytes)
		if err != nil {
			return false
		}
		return vk.Verify(msg, value, proof)
	}))

	js.Global().Set("pqgo", api)
	<-make(chan struct{})
}
