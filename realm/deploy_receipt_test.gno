package deploy_receipt

import (
	"strconv"
	"strings"
	"testing"
)

const alice address = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"
const bob address = "g15vj5q08amlvyd0nx6zjgcvwq2d0gt9fcchrvum"
const target = "gno.land/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5/widget"
const commit = "0123456789abcdef0123456789abcdef01234567"
const digestA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const digestB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

func TestMatchesSignedObservation(cur realm, t *testing.T) {
	testing.SetRealm(testing.NewUserRealm(alice))
	id := Publish(cross(cur), "v1.0.0", target, "cncpyro/deploy-receipt", commit, digestA, bob)
	if Status(id) != "pending" {
		t.Fatal("new release must be pending")
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	if Review(cross(cur), id, digestA) != "match" || Status(id) != "match" {
		t.Fatal("review did not persist the match")
	}
	detail := Render("receipt/" + strconv.Itoa(id))
	if !strings.Contains(detail, "**MATCH**") || !strings.Contains(detail, digestA) {
		t.Fatal("receipt detail omitted the match evidence")
	}
}

func TestShowsMismatchAndBothDigests(cur realm, t *testing.T) {
	testing.SetRealm(testing.NewUserRealm(alice))
	id := Publish(cross(cur), "v2.0.0", target, "cncpyro/deploy-receipt", commit, digestA, bob)
	testing.SetRealm(testing.NewUserRealm(bob))
	if Review(cross(cur), id, digestB) != "mismatch" || Status(id) != "mismatch" {
		t.Fatal("the signed mismatch must remain visible")
	}
	detail := Render("receipt/" + strconv.Itoa(id))
	if !strings.Contains(detail, "**MISMATCH**") || !strings.Contains(detail, digestA) || !strings.Contains(detail, digestB) {
		t.Fatal("receipt detail omitted the digest difference")
	}
}

func TestNamespacedPaths(t *testing.T) {
	if !sameNamespace(target, alice) || sameNamespace(target, bob) || sameNamespace(target+"/../other", alice) {
		t.Fatal("namespace check accepted the wrong publisher or path")
	}
}
